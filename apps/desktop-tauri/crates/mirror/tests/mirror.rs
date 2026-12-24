use context_mirror::{Fetch, Fetched, Mirror, Saved, OFFLINE_NOTICE_ID};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tempfile::{tempdir, TempDir};

const LIVE: &str = "https://context.lc/console";
const HTML: &str = "text/html; charset=utf-8";
const JS: &str = "text/javascript";

type Answer = (u16, Vec<(String, String)>, Vec<u8>);

#[derive(Default)]
struct Site {
    files: HashMap<String, Answer>,
    asked: Mutex<Vec<String>>,
}

impl Site {
    fn with(mut self, path: &str, kind: &str, body: &str) -> Self {
        let headers = vec![("content-type".into(), kind.into())];
        self.files.insert(
            format!("https://context.lc{path}"),
            (200, headers, body.into()),
        );
        self
    }

    fn header(mut self, path: &str, name: &str, value: &str) -> Self {
        let file = self.files.get_mut(&format!("https://context.lc{path}"));
        file.unwrap().1.push((name.into(), value.into()));
        self
    }

    fn asked(&self) -> Vec<String> {
        std::mem::take(&mut self.asked.lock().unwrap())
    }
}

impl Fetch for Site {
    async fn get(&self, url: &str, limit: u64) -> Option<Fetched> {
        self.asked.lock().unwrap().push(url.to_owned());
        let (status, headers, body) = self.files.get(url)?.clone();
        (body.len() as u64 <= limit).then_some(Fetched {
            status,
            headers,
            body,
        })
    }
}

fn console() -> Site {
    Site::default()
        .with(
            "/console",
            HTML,
            r#"<html><head><link rel="stylesheet" href="/fonts.css"></head><body><script src="/_expo/static/js/web/entry-1.js" defer></script></body></html>"#,
        )
        .with("/fonts.css", "text/css", r#"@font-face{src:url("/a.woff2") format("woff2")}"#)
        .with("/a.woff2", "font/woff2", "FONT")
        .with("/_expo/static/js/web/entry-1.js", JS, r#"load("/_expo/static/js/web/Later-2.js")"#)
        .with("/_expo/static/js/web/Later-2.js", JS, "window.later='</script>'")
}

fn loaded() -> Vec<String> {
    ["/fonts.css", "/a.woff2", "/_expo/static/js/web/entry-1.js"]
        .map(|p| format!("https://context.lc{p}"))
        .to_vec()
}

fn open(dir: &TempDir) -> Mirror {
    Mirror::open(dir.path(), LIVE, "1.0.0").unwrap()
}

fn current(dir: &TempDir) -> PathBuf {
    dir.path().join("mirror/v2/current")
}

fn body(mirror: &Mirror, path: &str, accept: &str) -> (u16, String) {
    let answer = mirror.respond(&format!("app://console{path}"), accept, "");
    (answer.status, String::from_utf8(answer.body).unwrap())
}

#[tokio::test]
async fn the_next_launch_shows_what_the_last_one_loaded() {
    let dir = tempdir().unwrap();
    let site = console();
    let mirror = open(&dir);
    assert!(!mirror.has_copy());
    let saved = mirror.snapshot(&site, LIVE, &loaded()).await;
    assert_eq!(
        saved,
        Saved::Copy {
            files: 5,
            downloaded: 5
        }
    );

    let again = open(&dir);
    assert!(again.has_copy());
    let (status, html) = body(&again, "/console", "text/html");
    assert_eq!(status, 200);
    assert!(html.contains(OFFLINE_NOTICE_ID) && html.contains(LIVE));
    // Somewhere inside the app is the app; a file that is not here is not.
    assert_eq!(body(&again, "/console/@someone?note=a", "text/html").0, 200);
    assert_eq!(body(&again, "/_expo/static/js/web/gone.js", "*/*").0, 404);
    assert_eq!(body(&again, "/gone.js", "text/html").0, 404);
    assert_eq!(
        body(&again, "/fonts.css", "text/css").1,
        site.files["https://context.lc/fonts.css"]
            .2
            .escape_ascii()
            .to_string()
            .replace("\\\"", "\"")
    );
    for elsewhere in [
        "https://context.lc/console",
        "app://other/console",
        "nonsense",
    ] {
        assert_eq!(
            again.respond(elsewhere, "text/html", "").status,
            404,
            "{elsewhere}"
        );
    }
}

#[tokio::test]
async fn code_nobody_has_opened_yet_is_kept_too_and_never_downloaded_twice() {
    let dir = tempdir().unwrap();
    let site = console();
    let mirror = open(&dir);
    mirror.snapshot(&site, LIVE, &loaded()).await;
    assert_eq!(
        body(&mirror, "/_expo/static/js/web/Later-2.js", "*/*").0,
        200
    );
    site.asked();
    let saved = mirror.snapshot(&site, LIVE, &loaded()).await;
    assert_eq!(
        saved,
        Saved::Copy {
            files: 5,
            downloaded: 3
        }
    );
    assert!(site.asked().iter().all(|url| !url.contains("/_expo/")));
}

#[tokio::test]
async fn the_pages_own_list_is_filtered_before_anything_is_asked_for() {
    let dir = tempdir().unwrap();
    let site = console();
    let mut list = loaded();
    list.extend(
        [
            "https://context.lc/api/notes",
            "https://cdn.example/x.js",
            "app://console/x.js",
            "file:///etc/passwd",
            "//attacker.invalid/x.js",
        ]
        .map(String::from),
    );
    list.extend((0..5_000).map(|n| format!("https://context.lc/a/{n}.js")));
    open(&dir).snapshot(&site, LIVE, &list).await;
    let asked = site.asked();
    assert_eq!(asked[0], LIVE);
    assert!(asked.len() <= 200, "{}", asked.len());
    assert!(asked
        .iter()
        .all(|url| url.starts_with("https://context.lc/") && !url.contains("/api")));
    // A window showing something else is not the console.
    for showing in ["https://attacker.invalid/", "app://console/", "about:blank"] {
        assert_eq!(
            open(&dir).snapshot(&site, showing, &[]).await,
            Saved::NoDocument
        );
    }
    assert!(site.asked().is_empty());
}

#[tokio::test]
async fn a_load_with_no_document_leaves_the_last_good_copy() {
    let dir = tempdir().unwrap();
    let mirror = open(&dir);
    mirror.snapshot(&console(), LIVE, &loaded()).await;
    let personal = console().header("/console", "set-cookie", "session=x");
    assert_eq!(
        mirror.snapshot(&personal, LIVE, &loaded()).await,
        Saved::NoDocument
    );
    // The script arrives and the document does not: the script must not stand in for it.
    let mut broken = console();
    broken.files.remove(LIVE);
    assert_eq!(
        mirror.snapshot(&broken, LIVE, &loaded()).await,
        Saved::NoDocument
    );
    assert_eq!(body(&open(&dir), "/console", "text/html").0, 200);
}

#[tokio::test]
async fn a_copy_this_app_must_not_show_is_deleted() {
    let dir = tempdir().unwrap();
    let make = || async { open(&dir).snapshot(&console(), LIVE, &loaded()).await };
    make().await;
    assert!(!Mirror::open(dir.path(), LIVE, "1.0.1").unwrap().has_copy());
    assert!(!current(&dir).exists());
    make().await;
    assert!(
        !Mirror::open(dir.path(), "https://context.example/console", "1.0.0")
            .unwrap()
            .has_copy()
    );

    let manifest = |change: &dyn Fn(String) -> String| {
        let path = current(&dir).join("manifest.json");
        let text = fs::read_to_string(&path).unwrap();
        fs::write(path, change(text)).unwrap();
    };
    let old = |text: String| {
        let at = text.find("\"savedAtMs\":").unwrap() + 12;
        let end = at + text[at..].find(',').unwrap();
        format!("{}1000{}", &text[..at], &text[end..])
    };
    let changes: [&dyn Fn(String) -> String; 3] =
        [&old, &|text| text[..text.len() / 2].to_owned(), &|text| {
            text.replace(HTML, "application/javascript")
        }];
    for change in changes {
        make().await;
        assert!(open(&dir).has_copy());
        manifest(change);
        assert!(!open(&dir).has_copy());
        assert!(!current(&dir).exists());
    }
}

#[tokio::test]
async fn a_crash_while_replacing_leaves_a_whole_copy() {
    let dir = tempdir().unwrap();
    open(&dir).snapshot(&console(), LIVE, &loaded()).await;
    let root = dir.path().join("mirror/v2");
    // Halfway through writing.
    fs::create_dir_all(root.join("pending/files")).unwrap();
    fs::write(root.join("pending/files/half"), "x").unwrap();
    assert_eq!(body(&open(&dir), "/console", "text/html").0, 200);
    // Between the two renames.
    fs::rename(root.join("current"), root.join("previous")).unwrap();
    let mirror = open(&dir);
    assert_eq!(body(&mirror, "/console", "text/html").0, 200);
    let saved = mirror.snapshot(&console(), LIVE, &loaded()).await;
    assert!(matches!(saved, Saved::Copy { .. }));
    assert_eq!(fs::read_dir(root).unwrap().count(), 1);
}

#[cfg(unix)]
#[tokio::test]
async fn a_link_planted_in_the_copy_is_not_followed() {
    let dir = tempdir().unwrap();
    let mirror = open(&dir);
    mirror.snapshot(&console(), LIVE, &loaded()).await;
    let secret = dir.path().join("secret");
    // The same length as what it stands in for, so only the link gives it away.
    fs::write(&secret, "XXXX").unwrap();
    for file in fs::read_dir(current(&dir).join("files")).unwrap() {
        let path = file.unwrap().path();
        if fs::read(&path).unwrap() == b"FONT" {
            fs::remove_file(&path).unwrap();
            std::os::unix::fs::symlink(&secret, &path).unwrap();
        }
    }
    assert_eq!(body(&mirror, "/a.woff2", "*/*").0, 404);
}

#[tokio::test]
async fn the_self_contained_document_names_no_file() {
    let dir = tempdir().unwrap();
    let mirror = open(&dir);
    assert_eq!(mirror.offline_document(), None);
    mirror.snapshot(&console(), LIVE, &loaded()).await;
    let html = mirror.offline_document().unwrap();
    assert!(
        !html.contains("src=\"/") && !html.contains("href=\"/"),
        "{html}"
    );
    assert!(html.contains(OFFLINE_NOTICE_ID));
    assert!(
        !html.contains("window.later"),
        "a script's own text must not be able to end its tag"
    );
}

#[test]
fn with_no_copy_the_page_says_so_and_escapes_what_it_is_told() {
    let dir = tempdir().unwrap();
    let answer = open(&dir).respond(
        "app://console/__offline",
        "",
        "<img src=x onerror=alert(1)>",
    );
    let html = String::from_utf8(answer.body).unwrap();
    assert!(html.contains("no saved copy") && html.contains(LIVE));
    assert!(!html.contains("<img") && !html.contains("window.desktop"));
    assert!(Mirror::open(dir.path(), "file:///etc/passwd", "1").is_none());
}

#[cfg(feature = "http")]
mod over_http {
    use context_mirror::{Fetch, HttpFetch};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn serve(answer: &'static str) -> (String, tokio::task::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}/x", listener.local_addr().unwrap());
        let request = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = vec![0; 4096];
            let read = socket.read(&mut request).await.unwrap();
            socket.write_all(answer.as_bytes()).await.unwrap();
            String::from_utf8_lossy(&request[..read]).to_lowercase()
        });
        (address, request)
    }

    #[tokio::test]
    async fn a_request_says_nothing_about_who_is_asking() {
        let (url, request) =
            serve("HTTP/1.1 200 OK\r\nset-cookie: a=b\r\ncontent-length: 2\r\n\r\nhi").await;
        let got = HttpFetch::new().unwrap().get(&url, 10).await.unwrap();
        assert_eq!(got.body, b"hi");
        let request = request.await.unwrap();
        assert!(
            !request.contains("cookie") && !request.contains("authorization"),
            "{request}"
        );
    }

    #[tokio::test]
    async fn a_redirect_is_reported_and_not_followed() {
        let (url, _request) = serve(
            "HTTP/1.1 302 Found\r\nlocation: http://127.0.0.1:1/\r\ncontent-length: 0\r\n\r\n",
        )
        .await;
        assert_eq!(
            HttpFetch::new()
                .unwrap()
                .get(&url, 10)
                .await
                .unwrap()
                .status,
            302
        );
    }

    #[tokio::test]
    async fn a_body_over_the_limit_is_abandoned_whether_or_not_it_says_so() {
        for answer in [
            "HTTP/1.1 200 OK\r\ncontent-length: 99999\r\n\r\n",
            "HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n0123456789ABCDEF",
        ] {
            let (url, _request) = serve(answer).await;
            assert!(HttpFetch::new().unwrap().get(&url, 10).await.is_none());
        }
    }

    /// The real console, for trying the document in a browser: `MIRROR_OUT=/tmp/x.html cargo test live -- --ignored`.
    #[tokio::test]
    #[ignore = "asks the live site"]
    async fn live_console() {
        let dir = tempfile::tempdir().unwrap();
        let live = "https://context.lc/console";
        let mirror = context_mirror::Mirror::open(dir.path(), live, "1").unwrap();
        let fetch = HttpFetch::new().unwrap();
        let resources = [
            "/context-fonts.css",
            "/libron.css",
            "/InstrumentSans-latin.woff2",
            "/Libron-Regular.woff2",
        ]
        .map(|p| format!("https://context.lc{p}"));
        println!("{:?}", mirror.snapshot(&fetch, live, &resources).await);
        println!("{:?}", mirror.snapshot(&fetch, live, &resources).await);
        if let Ok(out) = std::env::var("MIRROR_OUT") {
            std::fs::write(out, mirror.offline_document().unwrap()).unwrap();
        }
    }
}
