//! The forwarder against a stand-in Context, with a real TLS client. Every name, grant and key here is made up.

use super::*;
use ed25519_dalek::{Signer, SigningKey, Verifier};
use http_body_util::{BodyExt, StreamBody};
use hyper::body::{Bytes, Frame};
use std::sync::Mutex;
use tokio::sync::mpsc;

const HOST: &str = "api.example.com";

struct Seen {
    method: String,
    headers: HeaderMap,
    body: Vec<u8>,
}

type Pieces = mpsc::UnboundedReceiver<Result<Frame<Bytes>, io::Error>>;

/// A stand-in Context: keeps what it was sent, and answers with the pieces the test sends.
struct Fake {
    url: String,
    seen: Arc<Mutex<Vec<Seen>>>,
    /// Closed once the forwarder has let go of the answer.
    pieces: mpsc::UnboundedSender<Result<Frame<Bytes>, io::Error>>,
}

async fn fake(answer: &'static [(&'static str, &'static str)]) -> Fake {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/machines/out", listener.local_addr().unwrap());
    let seen: Arc<Mutex<Vec<Seen>>> = Arc::default();
    let (pieces, rx) = mpsc::unbounded_channel();
    let (kept, rx) = (seen.clone(), Arc::new(Mutex::new(Some(rx))));
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let (kept, rx) = (kept.clone(), rx.clone());
            let service = hyper::service::service_fn(move |req: Request<Incoming>| {
                let (kept, rx) = (kept.clone(), rx.clone());
                async move {
                    let (head, body) = req.into_parts();
                    let body = body.collect().await?.to_bytes().to_vec();
                    kept.lock().unwrap().push(Seen {
                        method: head.method.to_string(),
                        headers: head.headers,
                        body,
                    });
                    let rx: Pieces = rx.lock().unwrap().take().unwrap_or_else(|| {
                        let (tx, rx) = mpsc::unbounded_channel();
                        let _ = tx.send(Ok(Frame::data(Bytes::from_static(b"again"))));
                        rx
                    });
                    let stream = futures_util::stream::unfold(rx, |mut rx| async move {
                        rx.recv().await.map(|p| (p, rx))
                    });
                    let mut r = Response::new(StreamBody::new(stream));
                    for (k, v) in answer {
                        r.headers_mut().append(*k, HeaderValue::from_static(v));
                    }
                    Ok::<_, hyper::Error>(r)
                }
            });
            tokio::spawn(
                hyper::server::conn::http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), service),
            );
        }
    });
    Fake { url, seen, pieces }
}

const USED: &[(&str, &str)] = &[("x-context-out", "used")];

impl Fake {
    fn piece(&self, words: &'static str) {
        self.pieces
            .send(Ok(Frame::data(Bytes::from_static(words.as_bytes()))))
            .unwrap();
    }
}

fn key() -> SigningKey {
    SigningKey::from_bytes(&[7; 32])
}

pub(super) fn spec(url: &str) -> Spec {
    Spec {
        machine_id: "m_test".into(),
        machine_grant: "cmg_made-up".into(),
        endpoint: url.replace("/machines/out", ""),
        run_id: "run_1".into(),
        run_token: "made-up-run-grant".into(),
        url: url.into(),
        hosts: vec![HOST.into(), "api.other.example".into()],
        only: None,
        ends_at_ms: now_ms() + 60_000,
        server: false,
        sign: Arc::new(|text| key().sign(text).to_bytes()),
    }
}

fn client_as(o: &Opened, password: &str) -> reqwest::Client {
    let proxy = reqwest::Proxy::https(format!("http://127.0.0.1:{}", o.port))
        .unwrap()
        .basic_auth(USER, password);
    reqwest::Client::builder()
        .proxy(proxy)
        .tls_built_in_root_certs(false)
        .add_root_certificate(reqwest::Certificate::from_pem(o.ca_pem.as_bytes()).unwrap())
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .unwrap()
}

fn client(o: &Opened) -> reqwest::Client {
    client_as(o, &o.password)
}

/// What the forwarder answers to these bytes, to its end.
async fn raw(o: &Opened, text: String) -> String {
    let mut s = TcpStream::connect(("127.0.0.1", o.port)).await.unwrap();
    s.write_all(text.as_bytes()).await.unwrap();
    let mut out = vec![];
    let _ = tokio::time::timeout(Duration::from_secs(5), s.read_to_end(&mut out)).await;
    String::from_utf8_lossy(&out).into_owned()
}

pub(super) fn connect(o: &Opened, to: &str) -> String {
    let word = STANDARD.encode(format!("{USER}:{}", o.password));
    format!("CONNECT {to} HTTP/1.1\r\nHost: {to}\r\nProxy-Authorization: Basic {word}\r\n\r\n")
}

async fn let_go(fake: &Fake) {
    tokio::time::timeout(Duration::from_secs(5), fake.pieces.closed())
        .await
        .expect("the request to Context was cut");
}

#[tokio::test]
async fn a_request_reaches_context_signed_and_without_the_made_up_login() {
    let fake = fake(&[
        ("x-context-out", "used"),
        ("set-cookie", "a=b"),
        ("x-from-website", "yes"),
    ])
    .await;
    let f = open(spec(&fake.url)).await.unwrap();
    fake.piece("hello");
    let answer = client(f.opened())
        .post(format!("https://{HOST}/v1/messages?beta=true"))
        .header("authorization", "Bearer context-adds-this")
        .header("x-api-key", "context-adds-this")
        .header("cookie", "c=d")
        .header("anthropic-beta", "one")
        .header("x-context-run", "run_someone_elses")
        .body("the question")
        .send()
        .await
        .unwrap();
    assert_eq!(answer.headers()["x-from-website"], "yes");
    assert!(!answer.headers().contains_key("set-cookie"));

    let seen = fake.seen.lock().unwrap().remove(0);
    let h = |name: &str| seen.headers[name].to_str().unwrap().to_string();
    assert_eq!(
        (seen.method.as_str(), &seen.body[..]),
        ("POST", &b"the question"[..])
    );
    assert_eq!(h("authorization"), "Bearer cmg_made-up");
    assert_eq!(h("x-context-run"), "run_1");
    assert_eq!(h("x-context-run-token"), "made-up-run-grant");
    assert_eq!(h("x-out-anthropic-beta"), "one");
    let all = format!("{:?}", seen.headers.keys().collect::<Vec<_>>());
    for gone in [
        "x-out-authorization",
        "x-out-x-api-key",
        "x-out-cookie",
        "x-out-host",
        "x-out-content-length",
        "x-out-proxy",
    ] {
        assert!(!all.contains(gone), "{gone} in {all}");
    }
    let address = format!("https://{HOST}/v1/messages?beta=true");
    assert_eq!(h("x-context-out-token"), URL_SAFE_NO_PAD.encode(&address));
    // Written out here rather than built by the code under test: this is what Context checks.
    let text = format!(
        "context-machine-out:v1\nm_test\nrun_1\nPOST\n{address}\n{}\n{}\n{:x}",
        h("x-context-at"),
        h("x-context-nonce"),
        Sha256::digest(b"made-up-run-grant")
    );
    let signature = URL_SAFE_NO_PAD.decode(h("x-context-signature")).unwrap();
    key()
        .verifying_key()
        .verify(
            text.as_bytes(),
            &ed25519_dalek::Signature::from_slice(&signature).unwrap(),
        )
        .unwrap();
}

#[tokio::test]
async fn each_request_has_its_own_nonce() {
    let fake = fake(USED).await;
    let f = open(spec(&fake.url)).await.unwrap();
    fake.piece("x");
    drop(fake.pieces);
    let c = client(f.opened());
    for _ in 0..2 {
        let r = c.get(format!("https://{HOST}/")).send().await.unwrap();
        r.bytes().await.unwrap();
    }
    let seen = fake.seen.lock().unwrap();
    let nonce = |i: usize| seen[i].headers["x-context-nonce"].clone();
    assert_ne!(nonce(0), nonce(1));
}

// Threat: "another program on this computer finds the port and spends the login".
#[tokio::test]
async fn a_program_without_the_password_is_refused() {
    let fake = fake(USED).await;
    let f = open(spec(&fake.url)).await.unwrap();
    let o = f.opened();
    let wrong = [
        String::new(),
        o.password[..o.password.len() - 1].to_string(),
        format!("{}x", o.password),
        random(32),
    ];
    for password in wrong {
        let r = client_as(o, &password)
            .get(format!("https://{HOST}/"))
            .send()
            .await;
        assert!(r.is_err());
    }
    let none = format!("CONNECT {HOST}:443 HTTP/1.1\r\n\r\n");
    assert!(raw(o, none).await.starts_with("HTTP/1.1 407"));
    // Not told apart from a website the run has no login for.
    let other = "CONNECT example.net:443 HTTP/1.1\r\n\r\n".to_string();
    assert!(raw(o, other).await.starts_with("HTTP/1.1 407"));
    assert!(fake.seen.lock().unwrap().is_empty());
}

// Threat: "a computer on the same network uses the forwarder".
#[cfg(target_os = "linux")]
#[tokio::test]
async fn it_listens_on_this_computer_only() {
    let fake = fake(USED).await;
    let f = open(spec(&fake.url)).await.unwrap();
    let port = format!(":{:04X}", f.opened().port);
    let listening = |file: &str| -> Vec<String> {
        std::fs::read_to_string(file)
            .unwrap_or_default()
            .lines()
            .filter_map(|l| {
                let mut w = l.split_whitespace().skip(1);
                let (at, _, state) = (w.next()?, w.next()?, w.next()?);
                (state == "0A" && at.ends_with(&port)).then(|| at.to_string())
            })
            .collect()
    };
    assert_eq!(listening("/proc/net/tcp"), [format!("0100007F{port}")]);
    assert!(listening("/proc/net/tcp6").is_empty());
}

// The same threat, tried: the right port and the right password, by the address other computers know this one by.
#[tokio::test]
async fn it_does_not_answer_at_the_computers_network_address() {
    let Some(ip) = my_address() else { return };
    let fake = fake(USED).await;
    let f = open(spec(&fake.url)).await.unwrap();
    let port = f.opened().port;
    assert!(TcpStream::connect((ip, port)).await.is_err());
    assert!(TcpStream::connect(("127.0.0.1", port)).await.is_ok());
}

// Threat: "a program knows, or keeps from an earlier run, where the forwarder is and what opens it".
#[tokio::test]
async fn each_run_has_a_port_and_a_password_nobody_can_know_before() {
    let fake = fake(USED).await;
    let mut open_now = vec![];
    for _ in 0..8 {
        open_now.push(open(spec(&fake.url)).await.unwrap());
    }
    let ports: std::collections::HashSet<_> = open_now.iter().map(|f| f.opened().port).collect();
    let words: std::collections::HashSet<_> = open_now
        .iter()
        .map(|f| f.opened().password.clone())
        .collect();
    assert_eq!((ports.len(), words.len()), (8, 8));
    // Given by the system each time, not counted up from one number.
    let mut sorted: Vec<_> = ports.into_iter().collect();
    sorted.sort_unstable();
    assert!(sorted.windows(2).any(|w| w[1] - w[0] > 2), "{sorted:?}");
    for w in &words {
        assert_eq!(URL_SAFE_NO_PAD.decode(w).unwrap().len(), 32);
    }
    // An earlier run's password opens nothing now.
    let old = open_now.remove(0);
    let kept = old.opened().password.clone();
    drop(old);
    let r = client_as(open_now[0].opened(), &kept)
        .get(format!("https://{HOST}/"))
        .send()
        .await;
    assert!(r.is_err());
    assert!(fake.seen.lock().unwrap().is_empty());
}

// Threat: "one run uses another's forwarder, and so the other's login".
#[tokio::test]
async fn one_runs_password_opens_no_other_runs() {
    let fake = fake(USED).await;
    let (a, b) = (
        open(spec(&fake.url)).await.unwrap(),
        open(spec(&fake.url)).await.unwrap(),
    );
    assert_ne!(a.opened().ca_pem, b.opened().ca_pem);
    let r = client_as(b.opened(), &a.opened().password)
        .get(format!("https://{HOST}/"))
        .send()
        .await;
    assert!(r.is_err());
    // And ending one leaves the other working.
    drop(a);
    fake.piece("still here");
    let r = client(b.opened())
        .get(format!("https://{HOST}/"))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 200);
}

#[tokio::test]
async fn a_long_streamed_answer_arrives_piece_by_piece() {
    let fake = fake(USED).await;
    let f = open(spec(&fake.url)).await.unwrap();
    let c = client(f.opened());
    fake.piece("piece");
    let mut r = c.get(format!("https://{HOST}/")).send().await.unwrap();
    // Each is sent only once the one before it has arrived, so one held back would stop this.
    for _ in 0..300 {
        assert_eq!(&r.chunk().await.unwrap().unwrap()[..], b"piece");
        fake.piece("piece");
    }
    drop(fake.pieces);
    assert_eq!(&r.chunk().await.unwrap().unwrap()[..], b"piece");
    assert!(r.chunk().await.unwrap().is_none());
}

const IN_PIECES: &[(&str, &str)] = &[("x-context-out", "used"), ("x-context-ending", "pieces")];

#[tokio::test]
async fn an_answer_in_pieces_arrives_as_it_was_and_as_it_comes() {
    let fake = fake(IN_PIECES).await;
    let f = open(spec(&fake.url)).await.unwrap();
    let c = client(f.opened());
    // Two in one go, then one whose length and words are both split.
    fake.piece("\0\0\0\x05first\0\0\0\x02, ");
    let mut r = c.get(format!("https://{HOST}/")).send().await.unwrap();
    assert!(!r.headers().contains_key("x-context-ending"));
    let mut got = vec![];
    while got.len() < 7 {
        got.extend_from_slice(&r.chunk().await.unwrap().unwrap());
    }
    // All of it is here before anything more is sent.
    for part in ["\0\0", "\0\x06sec", "ond", "\0\0\0", "\0"] {
        fake.piece(part);
    }
    while let Some(more) = r.chunk().await.unwrap() {
        got.extend_from_slice(&more);
    }
    assert_eq!(got, b"first, second");
    let seen = fake.seen.lock().unwrap();
    assert_eq!(seen[0].headers["x-context-ending"], "pieces");
}

// Threat: "half an answer is taken for all of it".
#[tokio::test]
async fn an_answer_in_pieces_without_its_end_is_cut_wherever_it_stops() {
    for sent in [
        "\0\0\0\x05first",
        "\0\0\0\x05fir",
        "\0\0\0\x05first\0\0\0",
        "\0",
        "",
    ] {
        let fake = fake(IN_PIECES).await;
        let f = open(spec(&fake.url)).await.unwrap();
        fake.piece(sent);
        drop(fake.pieces);
        // It ends without an error on the way here, as a cut one can.
        let got = client(f.opened())
            .get(format!("https://{HOST}/"))
            .send()
            .await;
        let whole = match got {
            Ok(r) => r.bytes().await.is_ok(),
            Err(_) => false,
        };
        assert!(!whole, "{sent:?}");
    }
}

// Threat: "a program the run left behind goes on using the login".
#[tokio::test]
async fn closing_it_cuts_an_open_answer_and_refuses_new_requests() {
    let fake = fake(USED).await;
    let f = open(spec(&fake.url)).await.unwrap();
    let o = f.opened().clone();
    let c = client(&o);
    fake.piece("first");
    let mut r = c.get(format!("https://{HOST}/")).send().await.unwrap();
    assert_eq!(&r.chunk().await.unwrap().unwrap()[..], b"first");
    drop(f);
    assert!(r.chunk().await.is_err(), "cut, not ended as if whole");
    let_go(&fake).await;
    assert!(c.get(format!("https://{HOST}/")).send().await.is_err());
    assert!(TcpStream::connect(("127.0.0.1", o.port)).await.is_err());
}

#[tokio::test]
async fn it_ends_by_itself_at_the_runs_end_time() {
    let fake = fake(USED).await;
    let mut s = spec(&fake.url);
    s.ends_at_ms = now_ms() + 1_500;
    let f = open(s).await.unwrap();
    fake.piece("first");
    let mut r = client(f.opened())
        .get(format!("https://{HOST}/"))
        .send()
        .await
        .unwrap();
    assert!(r.chunk().await.unwrap().is_some());
    let cut = tokio::time::timeout(Duration::from_secs(5), r.chunk()).await;
    assert!(cut.expect("cut at the end time").is_err());
    let_go(&fake).await;
    assert!(TcpStream::connect(("127.0.0.1", f.opened().port))
        .await
        .is_err());
}

// Threat: "a computer slept through the run's end, and its timers haven't caught up".
#[tokio::test]
async fn a_request_after_the_end_time_is_refused_whatever_the_timer_says() {
    let fake = fake(USED).await;
    let (mut shared, ca_pem) = ready(spec(&fake.url)).unwrap();
    shared.spec.ends_at_ms = now_ms();
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let o = Opened {
        port: listener.local_addr().unwrap().port(),
        password: shared.password.clone(),
        ca_pem,
    };
    let task = tokio::spawn(accept(listener, Arc::new(shared)));
    let r = client(&o).get(format!("https://{HOST}/")).send().await;
    assert_eq!(r.unwrap().status(), 403);
    assert!(fake.seen.lock().unwrap().is_empty());
    task.abort();
}

// Threat: "the run asks for one website and names another inside, to have a login sent there".
#[tokio::test]
async fn a_request_naming_another_website_inside_is_refused() {
    let fake = fake(USED).await;
    let f = open(spec(&fake.url)).await.unwrap();
    let r = client(f.opened())
        .get(format!("https://{HOST}/"))
        .header("host", "evil.example")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 421);
    assert!(fake.seen.lock().unwrap().is_empty());
}

#[test]
fn nothing_in_a_request_changes_its_website() {
    let at = |uri: &str, named: &str| {
        let mut h = HeaderMap::new();
        h.insert("host", HeaderValue::from_str(named).unwrap());
        address(&uri.parse().unwrap(), &h, HOST)
    };
    let whole = format!("https://{HOST}/a?b=c");
    assert_eq!(at("/a?b=c", HOST).as_deref(), Some(whole.as_str()));
    assert_eq!(at("/a?b=c", "API.example.com:443"), Some(whole));
    assert_eq!(at("*", HOST), None);
    assert_eq!(at("https://evil.example/", HOST), None);
    assert_eq!(at("evil.example:443", HOST), None);
    assert_eq!(at("/", "evil.example"), None);
    assert_eq!(at("/", &format!("{HOST}:8443")), None);
    assert_eq!(
        address(&"/".parse().unwrap(), &HeaderMap::new(), HOST),
        None
    );
}

#[tokio::test]
async fn only_plain_https_to_a_named_website_is_opened() {
    let fake = fake(USED).await;
    let f = open(spec(&fake.url)).await.unwrap();
    let o = f.opened();
    let answer = raw(o, connect(o, &format!("{HOST}:80"))).await;
    assert!(answer.starts_with("HTTP/1.1 403"), "{answer}");
    let plain = connect(o, "x:1").replace("CONNECT x:1", &format!("GET http://{HOST}/"));
    assert!(raw(o, plain).await.starts_with("HTTP/1.1 405"));
    let r = client(o)
        .get(format!("https://{HOST}/"))
        .header("connection", "upgrade")
        .header("upgrade", "websocket")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 426);
    assert!(fake.seen.lock().unwrap().is_empty());
}

// Threat: "the run reaches this computer's own ports as the account the forwarder runs in".
#[tokio::test]
async fn this_computer_is_not_reached_through_it() {
    let fake = fake(USED).await;
    let f = open(spec(&fake.url)).await.unwrap();
    let o = f.opened();
    let port = o.port;
    for host in [
        "127.0.0.1",
        "localhost",
        "0.0.0.0",
        "[::1]",
        "[::ffff:127.0.0.1]",
    ] {
        let answer = raw(o, connect(o, &format!("{host}:{port}"))).await;
        assert!(answer.starts_with("HTTP/1.1 502"), "{host}: {answer}");
    }
    assert!(this_computer("169.254.169.254".parse().unwrap()));
    assert!(!this_computer("192.0.2.1".parse().unwrap()));
}

// Threat: "the run reaches a port of this computer's by the address it has on its network".
#[tokio::test]
async fn this_computer_is_not_reached_by_its_network_address() {
    let Some(ip) = my_address() else { return };
    let service = TcpListener::bind((ip, 0)).await.unwrap();
    let port = service.local_addr().unwrap().port();
    let fake = fake(USED).await;
    for server in [false, true] {
        let mut s = spec(&fake.url);
        s.server = server;
        let f = open(s).await.unwrap();
        let answer = raw(f.opened(), connect(f.opened(), &format!("{ip}:{port}"))).await;
        assert!(answer.starts_with("HTTP/1.1 502"), "{ip}: {answer}");
    }
}

// Threat: "a bot sends what it read to a website its environment does not name".
#[tokio::test]
async fn a_network_rule_lets_only_its_websites_through() {
    let rule = |only: Option<&[&str]>| {
        let mut s = spec("https://mcp.context.example/machines/out");
        s.only = only.map(|names| names.iter().map(|n| n.to_string()).collect());
        s
    };
    let some = rule(Some(&["registry.example", "*.packages.example"]));
    for (host, port, lets) in [
        ("registry.example", 443, true),
        ("a.packages.example", 443, true),
        ("a.b.packages.example", 443, true),
        ("mcp.context.example", 443, true),
        ("registry.example", 80, false),
        ("registry.example", 22, false),
        ("mcp.context.example", 80, false),
        ("packages.example", 443, false),
        (".packages.example", 443, false),
        ("evilpackages.example", 443, false),
        ("a.registry.example", 443, false),
        ("registry.example.evil.example", 443, false),
        ("1.1.1.1", 443, false),
    ] {
        assert_eq!(let_through(host, port, &some), lets, "{host}:{port}");
        assert!(let_through(host, port, &rule(None)));
        let home = host == "mcp.context.example" && port == 443;
        assert_eq!(let_through(host, port, &rule(Some(&[]))), home, "{host}");
    }

    // Tried: the website is there, and only the rule is in the way.
    let website = TcpListener::bind((my_address().unwrap_or([127, 0, 0, 1].into()), 0))
        .await
        .unwrap();
    let to = website.local_addr().unwrap().to_string();
    let fake = fake(USED).await;
    let mut s = spec(&fake.url);
    s.only = Some(vec!["registry.example".into()]);
    let f = open(s).await.unwrap();
    let answer = raw(f.opened(), connect(f.opened(), &to)).await;
    assert!(answer.starts_with("HTTP/1.1 403"), "{answer}");
    // Its logins' websites are its own, whatever the rule says.
    let answer = raw(f.opened(), connect(f.opened(), &format!("{HOST}:443"))).await;
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
}

// Threat: "a box on a server reaches another box, or the provider's own machines, through the forwarder".
#[tokio::test]
async fn a_server_reaches_no_private_address() {
    for ip in [
        "10.0.0.1",
        "172.16.0.1",
        "172.31.255.255",
        "192.168.1.1",
        "100.64.0.1",
        "255.255.255.255",
        "fc00::1",
        "fd12::1",
        "ff02::1",
        "::ffff:10.0.0.1",
        "64:ff9b::a00:1",
        "2002:a00:1::",
    ] {
        let ip = ip.parse().unwrap();
        assert!(!open_to(ip, true) && open_to(ip, false), "{ip}");
    }
    for ip in ["1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700::1"] {
        assert!(open_to(ip.parse().unwrap(), true), "{ip}");
    }
    // Tried, where this computer has such an address: a personal one reaches it (the test above), a server doesn't.
    let Some(ip) = my_address().filter(|ip| private(*ip)) else {
        return;
    };
    let other = TcpListener::bind((ip, 0)).await.unwrap();
    let fake = fake(USED).await;
    let mut s = spec(&fake.url);
    s.server = true;
    let f = open(s).await.unwrap();
    let to = other.local_addr().unwrap().to_string();
    let answer = raw(f.opened(), connect(f.opened(), &to)).await;
    assert!(answer.starts_with("HTTP/1.1 502"), "{answer}");
}

#[tokio::test]
async fn an_answer_that_is_not_contexts_is_never_shown_as_the_websites() {
    let fake = fake(&[("server", "something-on-the-way")]).await;
    let f = open(spec(&fake.url)).await.unwrap();
    fake.piece("a page");
    let r = client(f.opened())
        .get(format!("https://{HOST}/"))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 502);
    assert_eq!(r.headers()["x-should-retry"], "false");
    assert_eq!(r.text().await.unwrap(), r#"{"error":"unreachable"}"#);
}

// Threat: "an assignment sends the machine's grant to somebody else's address".
#[tokio::test]
async fn the_machines_grant_goes_to_its_own_context_only() {
    let no = |change: &dyn Fn(&mut Spec)| {
        let mut s = spec("https://mcp.example.com/machines/out");
        assert!(check(&mut s).is_ok());
        change(&mut s);
        assert!(check(&mut s).is_err());
    };
    no(&|s| s.url = "https://evil.example/machines/out".into());
    no(&|s| s.url = "http://mcp.example.com/machines/out".into());
    no(&|s| s.url = "https://mcp.example.com@evil.example/".into());
    no(&|s| {
        s.url = "http://mcp.example.com/".into();
        s.endpoint = s.url.clone();
    });
    no(&|s| s.hosts = vec![]);
    no(&|s| s.hosts = vec!["*.example.com".into()]);
    no(&|s| s.hosts = vec!["10.0.0.1".into()]);
    no(&|s| s.hosts = vec!["localhost".into()]);
    no(&|s| s.hosts = vec!["mcp.example.com".into()]);
    no(&|s| s.ends_at_ms = now_ms());
}

/// This computer's own address on its network, or None where it has none.
fn my_address() -> Option<IpAddr> {
    let s = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    // Sends nothing: it only picks the address a packet would leave from.
    s.connect("192.0.2.1:9").ok()?;
    Some(s.local_addr().ok()?.ip()).filter(|ip| !this_computer(*ip))
}

#[tokio::test]
async fn any_other_website_passes_through_unopened() {
    let fake = fake(USED).await;
    let f = open(spec(&fake.url)).await.unwrap();
    // Every website a test can have is on this computer, which is refused: so it is found, asked and turned back here,
    // and what one that isn't gets is tried by itself below.
    let Some(ip) = my_address() else { return };
    let website = TcpListener::bind((ip, 0)).await.unwrap();
    let to = website.local_addr().unwrap();
    let answer = raw(f.opened(), connect(f.opened(), &to.to_string())).await;
    assert!(answer.starts_with("HTTP/1.1 502"), "{answer}");
    let (mut turned_back, _) = website.accept().await.unwrap();
    assert_eq!(turned_back.read(&mut [0u8; 10]).await.unwrap(), 0);

    let near = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let mut s = TcpStream::connect(near.local_addr().unwrap())
        .await
        .unwrap();
    let (stream, _) = near.accept().await.unwrap();
    let out = TcpStream::connect(to).await.unwrap();
    let (mut there, _) = website.accept().await.unwrap();
    let going = tokio::spawn(through(stream, out));
    let head = read_head(&mut s).await.unwrap();
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");
    s.write_all(b"not opened").await.unwrap();
    let mut got = [0u8; 10];
    there.read_exact(&mut got).await.unwrap();
    assert_eq!(&got, b"not opened");
    // And goes with the run, like everything else.
    going.abort();
    let cut = tokio::time::timeout(Duration::from_secs(5), there.read(&mut got)).await;
    assert!(matches!(cut, Ok(Ok(0) | Err(_))));
    assert!(fake.seen.lock().unwrap().is_empty());
}

mod real;

#[cfg(target_os = "linux")]
mod boxes;
