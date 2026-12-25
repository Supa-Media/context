use super::*;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{duplex, DuplexStream};
use tokio_rustls::rustls::{self, crypto::ring, pki_types::ServerName};

const HOST: &str = "registry.example";

fn block(what: &[u8]) -> Vec<u8> {
    [&(what.len() as u16).to_be_bytes(), what].concat()
}

fn extension(kind: u16, body: &[u8]) -> Vec<u8> {
    [&kind.to_be_bytes()[..], &block(body)].concat()
}

fn server_name(name: &str) -> Vec<u8> {
    let one = [&[0u8][..], &block(name.as_bytes())].concat();
    extension(SERVER_NAME, &block(&one))
}

/// A first message with these extensions, not in a record yet.
fn message(extensions: &[Vec<u8>]) -> Vec<u8> {
    let body = [
        &[3, 3][..],
        &[7; 32],
        &[0],
        &block(&[0x13, 0x01]),
        &[1, 0],
        &block(&extensions.concat()),
    ]
    .concat();
    let long = (body.len() as u32).to_be_bytes();
    [&[1][..], &long[1..], &body].concat()
}

fn in_record(kind: u8, what: &[u8]) -> Vec<u8> {
    [&[kind, 3, 1][..], &block(what)].concat()
}

fn server_hello(random: &[u8; 32]) -> Vec<u8> {
    in_record(
        HANDSHAKE,
        &[&[2, 0, 0, 40, 3, 3][..], random, &[0; 6]].concat(),
    )
}

/// What `is` says of a program that sends `said`, one after another, to a website that answers `answers`; and
/// everything that website got.
async fn tried(said: &[Vec<u8>], answers: &[Vec<u8>]) -> (Option<()>, Vec<u8>) {
    let (mut program, mut at_program) = duplex(1 << 20);
    let (mut website, mut at_website) = duplex(1 << 20);
    program.write_all(&said.concat()).await.unwrap();
    website.write_all(&answers.concat()).await.unwrap();
    program.shutdown().await.unwrap();
    website.shutdown().await.unwrap();
    let is = is(&mut at_program, &mut at_website, HOST).await;
    drop(at_website);
    let mut got = vec![];
    website.read_to_end(&mut got).await.unwrap();
    (is, got)
}

// Threat: "a run asks for a website its rule allows, and names another one inside the connection".
#[tokio::test]
async fn only_the_website_asked_for_may_be_named_inside() {
    let good = in_record(HANDSHAKE, &message(&[server_name(HOST)]));
    let answer = [server_hello(&[9; 32])];
    assert_eq!(
        tried(std::slice::from_ref(&good), &answer).await,
        (Some(()), good)
    );
    // Programs may write it in capitals, or cut the message in pieces.
    let whole = message(&[
        extension(43, &[2, 3, 4]),
        server_name(HOST),
        extension(21, &[0; 90]),
    ]);
    let cut: Vec<_> = whole.chunks(3).map(|c| in_record(HANDSHAKE, c)).collect();
    assert_eq!(tried(&cut, &answer).await, (Some(()), cut.concat()));
    let shouted = in_record(HANDSHAKE, &message(&[server_name("Registry.EXAMPLE")]));
    assert_eq!(tried(&[shouted], &answer).await.0, Some(()));

    let two = [
        &[0u8][..],
        &block(HOST.as_bytes()),
        &[0],
        &block(b"evil.example"),
    ]
    .concat();
    let other = message(&[server_name("evil.example")]);
    let cut: Vec<u8> = other
        .chunks(1)
        .flat_map(|c| in_record(HANDSHAKE, c))
        .collect();
    let mut longer = message(&[server_name(HOST)]);
    longer.push(0);
    for (why, said) in [
        ("another name", in_record(HANDSHAKE, &other)),
        ("another name, in pieces", cut),
        ("no name", in_record(HANDSHAKE, &message(&[]))),
        (
            "a longer name",
            in_record(HANDSHAKE, &message(&[server_name("a.registry.example")])),
        ),
        (
            "a dot more",
            in_record(HANDSHAKE, &message(&[server_name("registry.example.")])),
        ),
        (
            "two names",
            in_record(
                HANDSHAKE,
                &message(&[server_name(HOST), server_name("evil.example")]),
            ),
        ),
        (
            "two in one",
            in_record(HANDSHAKE, &message(&[extension(SERVER_NAME, &block(&two))])),
        ),
        (
            "an encrypted name",
            in_record(
                HANDSHAKE,
                &message(&[server_name(HOST), extension(0xfe0d, &[0; 9])]),
            ),
        ),
        (
            "its older form",
            in_record(
                HANDSHAKE,
                &message(&[server_name(HOST), extension(0xffce, &[0; 9])]),
            ),
        ),
        ("more after it", in_record(HANDSHAKE, &longer)),
        (
            "not a first message",
            in_record(HANDSHAKE, &[2, 0, 0, 1, 0]),
        ),
        ("something else first", in_record(DATA, b"hello")),
        (
            "not encrypted at all",
            b"GET / HTTP/1.1\r\nHost: evil.example\r\n\r\n".to_vec(),
        ),
        ("too long", vec![HANDSHAKE, 3, 1, 0xff, 0xff]),
        ("nothing", vec![]),
    ] {
        let (is, got) = tried(&[said], &answer).await;
        assert_eq!((is, got.len()), (None, 0), "{why}");
    }
}

// Threat: "it names the right one, makes the website ask again, and names another one then".
#[tokio::test]
async fn asked_again_a_program_gives_the_same_name() {
    let good = in_record(HANDSHAKE, &message(&[server_name(HOST)]));
    let evil = in_record(HANDSHAKE, &message(&[server_name("evil.example")]));
    let change = in_record(CHANGE_CIPHER, &[1]);
    let early = in_record(DATA, &[5; 20]);
    let again = [server_hello(&AGAIN)];

    let said = [good.clone(), early.clone(), change.clone(), good.clone()];
    assert_eq!(tried(&said, &again).await, (Some(()), said.concat()));
    let said = [good.clone(), change.clone(), evil];
    let (is, got) = tried(&said, &again).await;
    assert_eq!((is, got), (None, [good.clone(), change].concat()));

    // A warning may come before the answer. An answer nobody can read ends it.
    let warned = [in_record(ALERT, &[1, 112]), server_hello(&[9; 32])];
    assert_eq!(
        tried(std::slice::from_ref(&good), &warned).await.0,
        Some(())
    );
    let unread = [in_record(HANDSHAKE, &[2, 0, 0])];
    assert_eq!(tried(std::slice::from_ref(&good), &unread).await.0, None);
    assert_eq!(tried(&[good], &[]).await.0, None);
}

/// A real program and a real website, each with a TLS of its own, and what the program read.
async fn real(
    asks: &'static str,
    client: rustls::ClientConfig,
    server: rustls::ServerConfig,
) -> std::io::Result<String> {
    let (program, mut at_program) = duplex(1 << 16);
    let (website, mut at_website): (DuplexStream, _) = duplex(1 << 16);
    tokio::spawn(async move {
        let to = tokio_rustls::TlsAcceptor::from(Arc::new(server));
        let mut to = to.accept(website).await?;
        to.write_all(b"hello").await?;
        to.shutdown().await
    });
    tokio::spawn(async move {
        if is(&mut at_program, &mut at_website, HOST).await.is_some() {
            let _ = tokio::io::copy_bidirectional(&mut at_program, &mut at_website).await;
        }
    });
    let read = async {
        let name = ServerName::try_from(asks).unwrap();
        let from = tokio_rustls::TlsConnector::from(Arc::new(client));
        let mut from = from.connect(name, program).await?;
        let mut got = String::new();
        from.read_to_string(&mut got).await?;
        Ok(got)
    };
    tokio::time::timeout(Duration::from_secs(10), read)
        .await
        .expect("it ends")
}

#[tokio::test]
async fn real_programs_and_websites_get_through() {
    let names = vec![HOST.to_string(), "evil.example".to_string()];
    let made = rcgen::generate_simple_self_signed(names).unwrap();
    let mut roots = rustls::RootCertStore::empty();
    roots.add(made.cert.der().clone()).unwrap();
    let provider = |groups: &[usize]| {
        let mut p = ring::default_provider();
        let all = p.kx_groups.clone();
        p.kx_groups = groups.iter().map(|i| all[*i]).collect();
        Arc::new(p)
    };
    let client = |groups: &[usize], versions: &[&'static rustls::SupportedProtocolVersion]| {
        rustls::ClientConfig::builder_with_provider(provider(groups))
            .with_protocol_versions(versions)
            .unwrap()
            .with_root_certificates(roots.clone())
            .with_no_client_auth()
    };
    let server = |groups: &[usize]| {
        let key =
            rustls::pki_types::PrivatePkcs8KeyDer::from(made.signing_key.serialize_der()).into();
        rustls::ServerConfig::builder_with_provider(provider(groups))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(vec![made.cert.der().clone()], key)
            .unwrap()
    };
    let (v12, v13) = (&rustls::version::TLS12, &rustls::version::TLS13);
    for (how, client, server) in [
        ("1.3", client(&[0, 1], &[v13]), server(&[0])),
        ("1.2", client(&[0, 1], &[v12]), server(&[0])),
        // The website wants a key the program did not send, so it asks again.
        ("asked again", client(&[0, 1], &[v13]), server(&[1])),
    ] {
        assert_eq!(real(HOST, client, server).await.unwrap(), "hello", "{how}");
    }
    let other = real("evil.example", client(&[0], &[v13]), server(&[0])).await;
    assert!(other.is_err(), "{other:?}");
}
