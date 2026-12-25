use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use context_mirror::{Fetch, Fetched, Mirror, Refreshed, Saved};
use std::collections::HashMap;
use std::fs;
use std::sync::Mutex;
use tempfile::tempdir;

const LIVE: &str = "https://context.lc/console";

#[derive(Default)]
struct Site {
    files: HashMap<String, (u16, String, String)>,
    asked: Mutex<Vec<String>>,
}

impl Site {
    fn put(&mut self, path: &str, kind: &str, body: &str) {
        let file = (200, kind.to_owned(), body.to_owned());
        self.files.insert(format!("https://context.lc{path}"), file);
    }
    fn asked(&self) -> Vec<String> {
        std::mem::take(&mut self.asked.lock().unwrap())
    }
}

impl Fetch for Site {
    async fn get(&self, url: &str, _limit: u64) -> Option<Fetched> {
        self.asked.lock().unwrap().push(url.to_owned());
        let (status, kind, body) = self.files.get(url)?.clone();
        Some(Fetched {
            status,
            headers: vec![("content-type".into(), kind)],
            body: body.into_bytes(),
        })
    }
}

fn build(entry: &str) -> Site {
    let mut site = Site::default();
    let html = format!(
        r#"<html><head><link rel="manifest" href="/m.webmanifest" /><link rel="preload" href="/a.woff2" as="font" crossorigin="anonymous" /><link rel="stylesheet" href="/fonts.css"><link rel="icon" href="/favicon.ico" /></head><body><script src="/_expo/static/js/web/{entry}.js" defer></script></body></html>"#
    );
    site.put("/console", "text/html", &html);
    site.put(
        "/fonts.css",
        "text/css",
        r#"a{src:url("/a.woff2")}b{src:url(/b.woff2)}"#,
    );
    site.put("/a.woff2", "font/woff2", "FIRST");
    site.put("/b.woff2", "font/woff2", "SECOND");
    let code = r#"load("/_expo/static/js/web/Later-2.js")"#;
    site.put(
        &format!("/_expo/static/js/web/{entry}.js"),
        "text/javascript",
        code,
    );
    site.put(
        "/_expo/static/js/web/Later-2.js",
        "text/javascript",
        "BYTES",
    );
    site
}

const STYLE: &str = "https://context.lc/fonts.css";

#[tokio::test]
async fn a_launch_names_the_kept_scripts_and_carries_none_of_their_bytes() {
    let dir = tempdir().unwrap();
    let mirror = Mirror::open(dir.path(), LIVE, "1").unwrap();
    assert_eq!(mirror.launch_document(), None, "nothing is kept yet");
    mirror
        .snapshot(&build("entry-1"), LIVE, &[STYLE.into()])
        .await;

    let html = mirror.launch_document().unwrap();
    assert!(html.contains(r#"<script src="app://console/_expo/static/js/web/entry-1.js" defer>"#));
    assert!(html.contains(
        r#""/_expo/static/js/web/Later-2.js":"app://console/_expo/static/js/web/Later-2.js""#
    ));
    assert!(!html.contains("BYTES") && !html.contains(r#"load("/"#));
    // The policy and the way back come before anything the page itself runs.
    let at = |needle: &str| html.find(needle).unwrap();
    assert!(at("Content-Security-Policy") < at("app://console/_expo"));
    assert!(!html.contains(r#"href="/fonts.css""#));
    for name in ["entry-1.js", "Later-2.js"] {
        let asked = format!("app://console/_expo/static/js/web/{name}");
        assert_eq!(mirror.respond(&asked, "*/*", "").status, 200);
    }
}

/// WebKit holds the first paint for a font it was told to load early, and asks
/// the console's service worker for it, which has to start first.
#[tokio::test]
async fn a_launch_asks_the_network_for_nothing_before_it_draws() {
    let dir = tempdir().unwrap();
    let mirror = Mirror::open(dir.path(), LIVE, "1").unwrap();
    mirror.snapshot(&build("entry-1"), LIVE, &[]).await;
    let html = mirror.launch_document().unwrap();
    assert!(!html.contains("<link rel=\"preload\""), "{html}");
    assert!(!html.contains("manifest") && !html.contains("favicon"));

    let (_, style) = html.split_once("href=\"data:text/css;base64,").unwrap();
    let style = STANDARD.decode(style.split('"').next().unwrap()).unwrap();
    let style = String::from_utf8(style).unwrap();
    let first = STANDARD.encode("FIRST");
    assert!(style.contains(&format!("url(\"data:font/woff2;base64,{first}\")")));
    // The one nobody asked for early stays where it was, and out of the document.
    assert!(style.contains("url(https://context.lc/b.woff2)"));
}

#[tokio::test]
async fn an_unchanged_console_costs_one_request() {
    let dir = tempdir().unwrap();
    let mirror = Mirror::open(dir.path(), LIVE, "1").unwrap();
    let site = build("entry-1");
    assert!(matches!(
        mirror.refresh(&site).await,
        Refreshed::Fetched(Saved::Copy { .. })
    ));
    site.asked();
    assert_eq!(mirror.refresh(&site).await, Refreshed::Same);
    assert_eq!(site.asked(), [LIVE]);
    assert!(Mirror::open(dir.path(), LIVE, "1")
        .unwrap()
        .launch_document()
        .is_some());
}

#[tokio::test]
async fn a_new_build_is_what_the_next_launch_opens_and_downloads_only_what_changed() {
    let dir = tempdir().unwrap();
    let mirror = Mirror::open(dir.path(), LIVE, "1").unwrap();
    mirror
        .snapshot(&build("entry-1"), LIVE, &[STYLE.into()])
        .await;
    let newer = build("entry-9");
    assert!(matches!(
        mirror.refresh(&newer).await,
        Refreshed::Fetched(Saved::Copy { files: 6, .. })
    ));
    let asked = newer.asked();
    assert!(
        !asked
            .iter()
            .any(|url| url.contains("Later-2") || url.contains("entry-1")),
        "{asked:?}"
    );
    let html = Mirror::open(dir.path(), LIVE, "1")
        .unwrap()
        .launch_document()
        .unwrap();
    assert!(html.contains("entry-9.js") && !html.contains("entry-1.js"));
}

#[tokio::test]
async fn a_failed_check_leaves_the_copy_alone() {
    let dir = tempdir().unwrap();
    let mirror = Mirror::open(dir.path(), LIVE, "1").unwrap();
    mirror.snapshot(&build("entry-1"), LIVE, &[]).await;
    let mut broken = build("entry-9");
    broken.files.get_mut(LIVE).unwrap().0 = 503;
    assert_eq!(mirror.refresh(&broken).await, Refreshed::Unreachable);
    assert_eq!(
        mirror.refresh(&Site::default()).await,
        Refreshed::Unreachable
    );
    let mut json = build("entry-9");
    json.put("/console", "application/json", "{}");
    assert_eq!(mirror.refresh(&json).await, Refreshed::Unreachable);
    assert!(mirror.launch_document().unwrap().contains("entry-1.js"));
}

#[tokio::test]
async fn a_copy_older_than_a_week_is_kept_for_offline_and_not_for_a_launch() {
    let dir = tempdir().unwrap();
    let mirror = Mirror::open(dir.path(), LIVE, "1").unwrap();
    let site = build("entry-1");
    mirror.snapshot(&site, LIVE, &[]).await;
    let path = dir.path().join("mirror/v2/current/manifest.json");
    let mut manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let day = 24 * 60 * 60 * 1000;
    let saved = manifest["savedAtMs"].as_i64().unwrap();
    manifest["savedAtMs"] = (saved - 8 * day).into();
    fs::write(&path, manifest.to_string()).unwrap();

    let mirror = Mirror::open(dir.path(), LIVE, "1").unwrap();
    assert_eq!(mirror.launch_document(), None);
    assert!(mirror.offline_document().is_some());
    // Seen to be the live build still, it is as good as new.
    assert_eq!(mirror.refresh(&site).await, Refreshed::Same);
    assert!(mirror.launch_document().is_some());
}

#[tokio::test]
async fn a_missing_script_is_a_hosted_launch_not_a_blank_one() {
    let dir = tempdir().unwrap();
    let mirror = Mirror::open(dir.path(), LIVE, "1").unwrap();
    mirror.snapshot(&build("entry-1"), LIVE, &[]).await;
    let files = dir.path().join("mirror/v2/current/files");
    for file in fs::read_dir(files).unwrap() {
        let file = file.unwrap().path();
        if fs::read_to_string(&file).unwrap().starts_with("load(") {
            fs::remove_file(file).unwrap();
        }
    }
    assert_eq!(mirror.launch_document(), None);
}
