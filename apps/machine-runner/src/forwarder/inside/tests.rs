use super::super::tests::{connect, spec};
use super::super::{accept, read_head, ready, Opened};
use super::*;
use http_body_util::BodyExt;
use rustls::pki_types::{pem::PemObject, CertificateDer};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const HOST: &str = "registry.example";

fn trust(cert: CertificateDer<'static>) -> rustls::RootCertStore {
    let mut roots = rustls::RootCertStore::empty();
    roots.add(cert).unwrap();
    roots
}

fn provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

/// A website on this computer, a run's whole forwarder with a network rule before it, and what a program there trusts.
struct World {
    opened: Opened,
    program: TlsConnector,
    going: tokio::task::JoinHandle<()>,
    /// The name each connection to the website gave, and each request it got with its body.
    names: Arc<std::sync::Mutex<Vec<String>>>,
    seen: Arc<std::sync::Mutex<Vec<String>>>,
}

impl Drop for World {
    fn drop(&mut self) {
        self.going.abort();
    }
}

async fn world(called: &[&str]) -> World {
    world_of(called, None).await
}

/// `called` is who the website can prove to be. One that is `brief` gives that answer once, then closes.
async fn world_of(called: &[&str], brief: Option<String>) -> World {
    let made = rcgen::generate_simple_self_signed(
        called.iter().map(|c| c.to_string()).collect::<Vec<_>>(),
    )
    .unwrap();
    let key = rustls::pki_types::PrivatePkcs8KeyDer::from(made.signing_key.serialize_der());
    let config = rustls::ServerConfig::builder_with_provider(provider())
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![made.cert.der().clone()], key.into())
        .unwrap();
    let tls = tokio_rustls::TlsAcceptor::from(Arc::new(config));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let at = listener.local_addr().unwrap();
    let names = Arc::new(std::sync::Mutex::new(vec![]));
    let seen = Arc::new(std::sync::Mutex::new(vec![]));
    let (n, s) = (names.clone(), seen.clone());
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let (tls, n, s, brief) = (tls.clone(), n.clone(), s.clone(), brief.clone());
            tokio::spawn(async move {
                let Ok(stream) = tls.accept(stream).await else {
                    return;
                };
                let name = stream.get_ref().1.server_name().unwrap_or("none");
                n.lock().unwrap().push(name.to_string());
                let service = hyper::service::service_fn(move |req: Request<Incoming>| {
                    let s = s.clone();
                    async move {
                        let host = req.headers()["host"].to_str().unwrap().to_string();
                        let line = format!("{} {host}{}", req.method(), req.uri());
                        let body = req.into_body().collect().await?.to_bytes();
                        let line = format!("{line} {}", String::from_utf8_lossy(&body));
                        s.lock().unwrap().push(line.clone());
                        Ok::<_, hyper::Error>(Response::new(Full::new(Bytes::from(line))))
                    }
                });
                if let Some(answer) = brief {
                    let (mut stream, mut some) = (stream, [0; 1024]);
                    let _ = stream.read(&mut some).await;
                    let _ = stream.write_all(answer.as_bytes()).await;
                    let _ = stream.flush().await;
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    let _ = stream.shutdown().await;
                    return;
                }
                let _ = hyper::server::conn::http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), service)
                    .await;
            });
        }
    });
    let mut spec = spec("https://mcp.context.example/machines/out");
    spec.only = Some(vec![HOST.into(), "*.packages.example".into()]);
    let (mut shared, pem) = ready(spec).unwrap();
    let website = trusting(trust(made.cert.der().clone())).unwrap();
    shared.inside.as_mut().unwrap().website = website;
    shared.stands_in = Some(at);
    let ca = CertificateDer::from_pem_slice(pem.as_bytes()).unwrap();
    let program = rustls::ClientConfig::builder_with_provider(provider())
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_root_certificates(trust(ca))
        .with_no_client_auth();
    let near = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let opened = Opened {
        port: near.local_addr().unwrap().port(),
        password: shared.password.clone(),
        ca_pem: pem,
    };
    World {
        opened,
        program: TlsConnector::from(Arc::new(program)),
        going: tokio::spawn(accept(near, Arc::new(shared))),
        names,
        seen,
    }
}

impl World {
    /// What a program gets for a CONNECT, and its end of the connection.
    async fn connect(&self, to: &str) -> (String, TcpStream) {
        let mut program = TcpStream::connect(("127.0.0.1", self.opened.port))
            .await
            .unwrap();
        let asks = connect(&self.opened, &format!("{to}:443"));
        program.write_all(asks.as_bytes()).await.unwrap();
        let answer = read_head(&mut program).await.unwrap();
        (answer, program)
    }

    async fn say(&self, name: &'static str, said: &str) -> io::Result<String> {
        self.say_to(HOST, name, said).await
    }

    /// Everything a program reads after it says `said` inside, or why it could not.
    async fn say_to(&self, to: &str, name: &'static str, said: &str) -> io::Result<String> {
        let (answer, program) = self.connect(to).await;
        assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
        let name = ServerName::try_from(name).unwrap();
        let mut program = self.program.connect(name, program).await?;
        program.write_all(said.as_bytes()).await?;
        let mut got = vec![];
        let read = program.read_to_end(&mut got);
        let _ = tokio::time::timeout(Duration::from_secs(5), read)
            .await
            .expect("it ends");
        Ok(String::from_utf8_lossy(&got).into_owned())
    }
}

#[tokio::test]
async fn a_website_of_the_rule_works_as_it_would() {
    let w = world(&[HOST, "a.packages.example"]).await;
    let said = "GET /a?b=c HTTP/1.1\r\nHost: Registry.Example\r\n\r\n\
        POST /up HTTP/1.1\r\nHost: registry.example:443\r\nTransfer-Encoding: chunked\r\n\r\n3\r\none\r\n4\r\n two\r\n0\r\n\r\n\
        PUT /last HTTP/1.1\r\nHost: registry.example\r\nContent-Length: 5\r\nConnection: close\r\n\r\nthree";
    let got = w.say(HOST, said).await.unwrap();
    assert_eq!(got.matches("HTTP/1.1 200 OK").count(), 3, "{got}");
    assert_eq!(
        *w.seen.lock().unwrap(),
        [
            "GET Registry.Example/a?b=c ",
            "POST registry.example:443/up one two",
            "PUT registry.example/last three",
        ]
    );
    // And one that is under a name of the rule.
    let under = "a.packages.example";
    let said = "GET / HTTP/1.1\r\nHost: a.packages.example\r\nConnection: close\r\n\r\n";
    let got = w.say_to(under, under, said).await.unwrap();
    assert!(got.starts_with("HTTP/1.1 200 OK"), "{got}");
    assert_eq!(*w.names.lock().unwrap(), [HOST, under]);
    // The rule itself comes first.
    let (answer, _) = w.connect("evil.example").await;
    assert!(answer.starts_with("HTTP/1.1 403"), "{answer}");
}

// Threat: "a run asks for a website its rule allows, and names another one inside the connection".
#[tokio::test]
async fn a_request_for_another_website_goes_no_further() {
    let w = world(&[HOST, "a.packages.example"]).await;
    let good = "GET /good HTTP/1.1\r\nHost: registry.example\r\n\r\n";
    for (why, said, status) in [
        ("another", "GET / HTTP/1.1\r\nHost: evil.example\r\n\r\n", 421),
        ("under it", "GET / HTTP/1.1\r\nHost: a.registry.example\r\n\r\n", 421),
        ("two", "GET / HTTP/1.1\r\nHost: registry.example\r\nHost: evil.example\r\n\r\n", 421),
        ("none", "GET / HTTP/1.1\r\n\r\n", 421),
        ("another port", "GET / HTTP/1.1\r\nHost: registry.example:80\r\n\r\n", 421),
        ("no port", "GET / HTTP/1.1\r\nHost: registry.example:evil.example\r\n\r\n", 421),
        ("a user", "GET / HTTP/1.1\r\nHost: registry.example@evil.example\r\n\r\n", 421),
        ("a full address", "GET https://evil.example/ HTTP/1.1\r\nHost: registry.example\r\n\r\n", 421),
        ("every address", "OPTIONS * HTTP/1.1\r\nHost: registry.example\r\n\r\n", 421),
        ("a way on", "CONNECT evil.example:443 HTTP/1.1\r\nHost: registry.example\r\n\r\n", 421),
        ("another protocol", "GET / HTTP/1.1\r\nHost: registry.example\r\nConnection: Upgrade\r\nUpgrade: h2c\r\n\r\n", 426),
        ("HTTP/2", "PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n", 400),
    ] {
        // As the first request of a connection, and after one that was good.
        let got = w.say(HOST, said).await.unwrap();
        let refused = format!("HTTP/1.1 {status}");
        // HTTP/2 may be refused before anything of ours reads it.
        assert!(got.starts_with(&refused) || (status == 400 && got.is_empty()), "{why}: {got}");
        let got = w.say(HOST, &format!("{good}{said}")).await.unwrap();
        assert!(got.starts_with("HTTP/1.1 200 OK"), "{why}: {got}");
        assert_eq!(got.matches("HTTP/1.1 200").count(), 1, "{why}: {got}");
        let seen = std::mem::take(&mut *w.seen.lock().unwrap());
        assert_eq!(seen, ["GET registry.example/good "], "{why}");
    }
    // One request that hides another, for a website that would go by its other length.
    let hidden = "POST / HTTP/1.1\r\nHost: registry.example\r\nContent-Length: 47\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\nGET / HTTP/1.1\r\nHost: evil.example\r\n\r\n";
    let got = w.say(HOST, hidden).await.unwrap();
    assert_eq!(got.matches("HTTP/1.1 200").count(), 1, "{got}");
    let seen = std::mem::take(&mut *w.seen.lock().unwrap());
    assert_eq!(seen, ["POST registry.example/ "]);
    // Whatever name a program gives as it connects, the website is asked for by its own.
    assert!(w.say("evil.example", good).await.is_err());
    assert!(w.names.lock().unwrap().iter().all(|n| n == HOST));
    assert!(w.seen.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_website_that_cant_prove_its_name_is_not_reached() {
    let w = world(&["evil.example"]).await;
    let (answer, _) = w.connect(HOST).await;
    assert!(answer.starts_with("HTTP/1.1 502"), "{answer}");
    assert!(w.names.lock().unwrap().is_empty());
}

// A program that thought the connection still open would send its next request to nobody.
#[tokio::test]
async fn a_website_that_closes_closes_the_programs_side_too() {
    let w = world_of(
        &[HOST],
        Some("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".into()),
    )
    .await;
    let asks = "GET / HTTP/1.1\r\nHost: registry.example\r\n\r\n";
    // `say` fails when the connection hasn't ended in five seconds.
    let got = w.say(HOST, asks).await.unwrap();
    assert!(
        got.starts_with("HTTP/1.1 200 OK") && got.ends_with("ok"),
        "{got}"
    );
    assert!(!got.contains("connection: close"), "{got}");
}

// An answer whose end is the connection's own end arrives whole, however slowly it is read.
#[tokio::test]
async fn an_answer_that_ends_with_the_connection_arrives_whole() {
    const LONG: usize = 3_000_000;
    let answer = format!("HTTP/1.1 200 OK\r\n\r\n{}", "x".repeat(LONG));
    let w = world_of(&[HOST], Some(answer)).await;
    let asks = "GET / HTTP/1.1\r\nHost: registry.example\r\n\r\n";
    let got = w.say(HOST, asks).await.unwrap();
    assert_eq!(got.matches('x').count(), LONG);
}
