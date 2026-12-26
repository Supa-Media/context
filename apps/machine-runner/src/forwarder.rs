//! The way a run uses a login its computer never holds.
//!
//! One forwarder for each run, inside the process that holds the machine's key.
//! It is an HTTPS proxy on this computer only: `127.0.0.1`, a random port and a
//! password made for the run. A request to one of the run's `hosts` is opened
//! here, with a certificate authority made for the run, and sent to Context
//! signed with the machine's key. Context checks the run, adds the login and
//! passes it on, so the login is never on this computer. Every other website
//! passes straight through, unopened, unless the run has a network rule: then
//! it is opened too, to hold the run to the websites the rule names
//! (`inside.rs`).
//!
//! Nothing that passes is logged, kept or written to disk: not an address, not
//! a header, not an error's words. Dropping the `Forwarder` closes the port and
//! cuts every open request, as does the run's end time.

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use hyper::body::{Body as _, Incoming};
use hyper::header::{HeaderMap, HeaderName, HeaderValue};
use hyper::{Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use rand::RngCore;
use sha2::{Digest, Sha256};
use std::io;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::{JoinHandle, JoinSet};
use tokio_rustls::TlsAcceptor;

mod inside;
mod pieces;

/// Signs with the machine's key. Only the text built in `signing_text` ever reaches it.
pub type Sign = Arc<dyn Fn(&[u8]) -> [u8; 64] + Send + Sync>;

/// What one run's forwarder is opened with, all of it from the assignment and the machine's own state, never from
/// the run.
pub struct Spec {
    pub machine_id: String,
    pub machine_grant: String,
    /// The address this machine is paired with. `url` must be on it, because the machine's grant goes there.
    pub endpoint: String,
    pub run_id: String,
    /// The run's own Context grant.
    pub run_token: String,
    pub url: String,
    pub hosts: Vec<String>,
    /// The other websites the run may reach, each a name or `*.` and a name: its environment's network rule. None is all
    /// of them. Context, which the run always needs, is let through either way.
    pub only: Option<Vec<String>>,
    /// Milliseconds since 1970.
    pub ends_at_ms: u64,
    /// Whether this computer is a server that runs its work in boxes: then no private address is reached through it.
    pub server: bool,
    pub sign: Sign,
}

/// What the run is given: no login, no key, and nothing of use on another computer.
#[derive(Clone)]
pub struct Opened {
    pub port: u16,
    pub password: String,
    /// The run's certificate authority. Its private key stays in this process.
    pub ca_pem: String,
}

pub struct Forwarder {
    opened: Opened,
    task: JoinHandle<()>,
}

impl Forwarder {
    pub fn opened(&self) -> &Opened {
        &self.opened
    }
}

impl Drop for Forwarder {
    fn drop(&mut self) {
        // The task owns the listener and every connection, so all of them go with it.
        self.task.abort();
    }
}

/// The name half of the proxy's user and password. It says nothing.
pub const USER: &str = "run";
/// How many connections one run may have open.
const MOST_OPEN: usize = 512;
/// How long a program may take to say what it wants, and a website to pick up.
const PATIENCE: Duration = Duration::from_secs(15);
/// A CONNECT request is a line and a few headers.
const LONGEST_HEAD: usize = 16 * 1024;

/// Headers of the tool's own that go no further: what Context sets itself, the made-up login, and whatever is
/// about one connection. `accept-encoding` too, so Context can read an answer for a login repeated in it.
const LEFT_OUT: &[&str] = &[
    "authorization",
    "x-api-key",
    "cookie",
    "host",
    "accept-encoding",
    "content-length",
    "expect",
];
const CONNECTION: &[&str] = &[
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
];

struct Shared {
    spec: Spec,
    password: String,
    tls: TlsAcceptor,
    client: reqwest::Client,
    /// How the websites of a network rule are opened. Without a rule nothing is.
    inside: Option<inside::Inside>,
    /// Where every website is, in a test: all it can have are on this computer, which `reach` refuses.
    #[cfg(test)]
    stands_in: Option<std::net::SocketAddr>,
}

impl Shared {
    /// A connection to a website that is not one of the run's logins'.
    async fn website(&self, host: &str, port: u16) -> Option<TcpStream> {
        #[cfg(test)]
        if let Some(at) = self.stands_in {
            return TcpStream::connect(at).await.ok();
        }
        let website = reach(host, port, self.spec.server).await?;
        (!came_back(&website)).then_some(website)
    }
}

pub async fn open(spec: Spec) -> io::Result<Forwarder> {
    let (shared, ca_pem) = ready(spec)?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let opened = Opened {
        port: listener.local_addr()?.port(),
        password: shared.password.clone(),
        ca_pem,
    };
    let left = Duration::from_millis(shared.spec.ends_at_ms.saturating_sub(now_ms()));
    let task = tokio::spawn(async move {
        let _ = tokio::time::timeout(left, accept(listener, Arc::new(shared))).await;
    });
    Ok(Forwarder { opened, task })
}

/// What every connection of the run needs, and the certificate authority the run is to trust.
fn ready(mut spec: Spec) -> io::Result<(Shared, String)> {
    check(&mut spec)?;
    let (authority, ca_pem) =
        Authority::new(&opened_names(&spec), spec.ends_at_ms).map_err(io::Error::other)?;
    let tls = authority
        .acceptor(spec.hosts.clone())
        .map_err(io::Error::other)?;
    let inside = match spec.only {
        Some(_) => Some(inside::Inside::new(authority)?),
        None => None,
    };
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(PATIENCE)
        .build()
        .map_err(|_| io::Error::other("no HTTP client"))?;
    let shared = Shared {
        password: random(32),
        spec,
        tls,
        client,
        inside,
        #[cfg(test)]
        stands_in: None,
    };
    Ok((shared, ca_pem))
}

/// Refuses what would send the machine's grant somewhere else, and names that are not plain websites.
fn check(spec: &mut Spec) -> io::Result<()> {
    let bad = |why: &str| Err(io::Error::new(io::ErrorKind::InvalidInput, why.to_string()));
    let (Ok(url), Ok(home)) = (
        reqwest::Url::parse(&spec.url),
        reqwest::Url::parse(&spec.endpoint),
    ) else {
        return bad("the logins address is not an address");
    };
    if crate::mcp_proxy::ensure_secure_endpoint(&spec.url).is_err() || url.origin() != home.origin()
    {
        return bad("the logins address is not this machine's Context");
    }
    if spec.ends_at_ms <= now_ms() {
        return bad("the run has ended");
    }
    if spec.hosts.is_empty() || spec.hosts.len() > 100 {
        return bad("no websites, or too many");
    }
    for host in &mut spec.hosts {
        match plain_host(host) {
            Some(h) if h.contains('.') && h.parse::<IpAddr>().is_err() => *host = h,
            _ => return bad("a website's name is not a plain one"),
        }
        if url.host_str() == Some(host.as_str()) {
            return bad("Context itself is not one of the websites");
        }
    }
    Ok(())
}

fn plain_host(host: &str) -> Option<String> {
    let host = host.strip_suffix('.').unwrap_or(host).to_ascii_lowercase();
    let ok = !host.is_empty()
        && host.len() <= 253
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'));
    ok.then_some(host)
}

/// Every website this may open, each a name that also covers what is under it.
fn opened_names(spec: &Spec) -> Vec<String> {
    let mut names = spec.hosts.clone();
    if let Some(only) = &spec.only {
        let home = reqwest::Url::parse(&spec.endpoint).ok();
        let home = home.and_then(|h| h.host_str().map(str::to_string));
        names.extend(home.filter(|h| h.contains('.') && h.parse::<IpAddr>().is_err()));
        names.extend(only.iter().map(|n| n.trim_start_matches("*.").to_string()));
    }
    names
}

/// A certificate authority for this run alone, good for its websites alone.
struct Authority {
    issuer: rcgen::Issuer<'static, rcgen::KeyPair>,
    from: time::OffsetDateTime,
    to: time::OffsetDateTime,
}

impl Authority {
    /// It, and its certificate for the run to trust.
    fn new(names: &[String], ends_at_ms: u64) -> Result<(Self, String), String> {
        use rcgen::{
            BasicConstraints, CertificateParams, DnType, GeneralSubtree, IsCa, Issuer, KeyPair,
            KeyUsagePurpose, NameConstraints,
        };
        let said = |e: rcgen::Error| e.to_string();
        let from = time::OffsetDateTime::now_utc() - time::Duration::days(1);
        let to = time::OffsetDateTime::from_unix_timestamp((ends_at_ms / 1000) as i64)
            .map_err(|e| e.to_string())?
            + time::Duration::days(1);

        let ca_key = KeyPair::generate().map_err(said)?;
        let mut ca = CertificateParams::default();
        ca.not_before = from;
        ca.not_after = to;
        ca.distinguished_name = rcgen::DistinguishedName::new();
        ca.distinguished_name
            .push(DnType::CommonName, "Context, for one run on this computer");
        ca.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
        ca.key_usages = vec![KeyUsagePurpose::KeyCertSign, KeyUsagePurpose::CrlSign];
        ca.name_constraints = Some(NameConstraints {
            permitted_subtrees: names.iter().cloned().map(GeneralSubtree::DnsName).collect(),
            excluded_subtrees: vec![],
        });
        let ca_cert = ca.self_signed(&ca_key).map_err(said)?;
        let issuer = Issuer::new(ca, ca_key);
        Ok((Self { issuer, from, to }, ca_cert.pem()))
    }

    /// The website's end of a connection, with one certificate for these names.
    fn acceptor(&self, names: Vec<String>) -> Result<TlsAcceptor, String> {
        use rcgen::{CertificateParams, DnType, ExtendedKeyUsagePurpose, KeyPair, KeyUsagePurpose};
        let said = |e: rcgen::Error| e.to_string();
        let key = KeyPair::generate().map_err(said)?;
        let mut leaf = CertificateParams::new(names).map_err(said)?;
        leaf.not_before = self.from;
        leaf.not_after = self.to;
        leaf.distinguished_name = rcgen::DistinguishedName::new();
        leaf.distinguished_name
            .push(DnType::CommonName, "Context forwarder");
        leaf.use_authority_key_identifier_extension = true;
        leaf.key_usages = vec![KeyUsagePurpose::DigitalSignature];
        leaf.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
        let cert = leaf.signed_by(&key, &self.issuer).map_err(said)?;

        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let mut config = rustls::ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|e| e.to_string())?
            .with_no_client_auth()
            .with_single_cert(
                vec![cert.der().clone()],
                rustls::pki_types::PrivatePkcs8KeyDer::from(key.serialize_der()).into(),
            )
            .map_err(|e| e.to_string())?;
        config.alpn_protocols = vec![b"http/1.1".to_vec()];
        Ok(TlsAcceptor::from(Arc::new(config)))
    }
}

async fn accept(listener: TcpListener, shared: Arc<Shared>) {
    let mut open = JoinSet::new();
    loop {
        tokio::select! {
            got = listener.accept() => match got {
                Ok((stream, from)) if from.ip().is_loopback() && open.len() < MOST_OPEN => {
                    open.spawn(connection(stream, shared.clone()));
                }
                Ok(_) => {}
                // Out of file handles: wait for some to close, without spinning.
                Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
            },
            Some(_) = open.join_next() => {}
        }
    }
}

async fn connection(mut stream: TcpStream, shared: Arc<Shared>) {
    let _ = stream.set_nodelay(true);
    let Ok(Some(head)) = tokio::time::timeout(PATIENCE, read_head(&mut stream)).await else {
        return;
    };
    let (host, port) = match asked(&head, &shared.password) {
        Ok(to) => to,
        Err(answer) => return say(&mut stream, answer).await,
    };
    if shared.spec.hosts.contains(&host) {
        if port != 443 {
            return say(&mut stream, "403 Forbidden").await;
        }
        say(&mut stream, "200 Connection established").await;
        let tls = tokio::time::timeout(PATIENCE, shared.tls.accept(stream)).await;
        let Ok(Ok(tls)) = tls else { return };
        let service = hyper::service::service_fn(move |req| {
            let (shared, host) = (shared.clone(), host.clone());
            async move { Ok::<_, std::convert::Infallible>(pass_on(req, &host, &shared).await) }
        });
        let _ = hyper::server::conn::http1::Builder::new()
            .serve_connection(TokioIo::new(tls), service)
            .await;
        return;
    }
    if !let_through(&host, port, &shared.spec) {
        return say(&mut stream, "403 Forbidden").await;
    }
    match (shared.website(&host, port).await, &shared.inside) {
        (Some(website), Some(inside)) => inside.serve(stream, website, &host, port).await,
        (Some(website), None) => through(stream, website).await,
        (None, _) => say(&mut stream, "502 Bad Gateway").await,
    }
}

/// A website that is not one of the run's: what it and the program say to each other, as it is.
async fn through(mut stream: TcpStream, mut website: TcpStream) {
    say(&mut stream, "200 Connection established").await;
    let _ = tokio::io::copy_bidirectional(&mut stream, &mut website).await;
}

async fn read_head(stream: &mut TcpStream) -> Option<String> {
    let mut head = vec![];
    let mut buf = [0u8; 2048];
    while !head.ends_with(b"\r\n\r\n") {
        let n = stream.read(&mut buf).await.ok()?;
        if n == 0 || head.len() + n > LONGEST_HEAD {
            return None;
        }
        head.extend_from_slice(&buf[..n]);
    }
    String::from_utf8(head).ok()
}

async fn say(stream: &mut TcpStream, answer: &str) {
    let more = match &answer[..3] {
        "200" => "",
        "407" => {
            "Proxy-Authenticate: Basic realm=\"run\"\r\nContent-Length: 0\r\nConnection: close\r\n"
        }
        _ => "Content-Length: 0\r\nConnection: close\r\n",
    };
    let _ = stream
        .write_all(format!("HTTP/1.1 {answer}\r\n{more}\r\n").as_bytes())
        .await;
}

/// The website a CONNECT asks for, or the answer that refuses it. The password comes first, so a program without it
/// learns nothing else.
fn asked(head: &str, password: &str) -> Result<(String, u16), &'static str> {
    let mut lines = head.split("\r\n");
    let first = lines.next().unwrap_or_default();
    let given = lines
        .filter_map(|l| l.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("proxy-authorization"))
        .and_then(|(_, v)| {
            let (scheme, v) = v.trim().split_once(' ')?;
            let v = STANDARD.decode(v.trim()).ok()?;
            scheme.eq_ignore_ascii_case("basic").then_some(v)
        })
        .unwrap_or_default();
    if !same(&given, format!("{USER}:{password}").as_bytes()) {
        return Err("407 Proxy Authentication Required");
    }
    let mut words = first.split(' ');
    if words.next() != Some("CONNECT") {
        return Err("405 Method Not Allowed");
    }
    let to = words.next().and_then(|to| {
        let (host, port) = to.rsplit_once(':')?;
        let host = match host.strip_prefix('[').and_then(|h| h.strip_suffix(']')) {
            Some(v6) => v6.parse::<std::net::Ipv6Addr>().ok()?.to_string(),
            None => plain_host(host)?,
        };
        Some((host, port.parse().ok()?))
    });
    to.ok_or("400 Bad Request")
}

/// Compared whole, so the time it takes says nothing about how much was right.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

/// Whether the environment's network rule lets the run reach this website, by the name it asked for.
fn let_through(host: &str, port: u16, spec: &Spec) -> bool {
    let Some(only) = &spec.only else { return true };
    let home = reqwest::Url::parse(&spec.endpoint).ok();
    if home.is_some_and(|h| h.host_str() == Some(host) && h.port_or_known_default() == Some(port)) {
        return true;
    }
    port == 443
        && only.iter().any(|name| match name.strip_prefix("*.") {
            Some(under) => host
                .strip_suffix(under)
                .is_some_and(|sub| sub.len() > 1 && sub.ends_with('.')),
            None => name == host,
        })
}

/// A website that is not one of the run's. Never this computer itself: this process may run as another account, and
/// must not open what that account can and the run can't.
async fn reach(host: &str, port: u16, server: bool) -> Option<TcpStream> {
    let connect = async {
        for at in tokio::net::lookup_host((host, port)).await.ok()? {
            if !open_to(at.ip(), server) {
                continue;
            }
            if let Ok(s) = TcpStream::connect(at).await {
                let _ = s.set_nodelay(true);
                return Some(s);
            }
        }
        None
    };
    tokio::time::timeout(PATIENCE, connect).await.ok()?
}

/// Whether a connection ended on this computer: by its address on a network, which `this_computer` can't know by looking.
fn came_back(s: &TcpStream) -> bool {
    match (s.local_addr(), s.peer_addr()) {
        (Ok(here), Ok(there)) => here.ip().to_canonical() == there.ip().to_canonical(),
        _ => true,
    }
}

/// Whether a run may open this address through the forwarder.
fn open_to(ip: IpAddr, server: bool) -> bool {
    !this_computer(ip) && !(server && private(ip))
}

/// An address inside somebody's own network, where a server's other boxes and its provider's machines are.
fn private(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            v4.is_private() || (a == 100 && b & 0xc0 == 64) || a >= 224
        }
        // Only addresses given out for the internet, less the two ranges that carry an IPv4 address inside.
        IpAddr::V6(v6) => {
            let s = v6.segments();
            s[0] & 0xe000 != 0x2000 || s[0] == 0x2002 || (s[0] == 0x2001 && s[1] == 0)
        }
    }
}

fn this_computer(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => v4.octets()[0] == 0 || v4.is_loopback() || v4.is_link_local(),
        IpAddr::V6(v6) => {
            v6.is_loopback() || v6.is_unspecified() || (v6.segments()[0] & 0xffc0) == 0xfe80
        }
    }
}

/// One request for one of the run's websites, sent to Context to have its login added.
async fn pass_on(req: Request<Incoming>, host: &str, shared: &Shared) -> Response<reqwest::Body> {
    let spec = &shared.spec;
    // By the clock on the wall too: a computer that slept through the end wakes with its timers late.
    if now_ms() >= spec.ends_at_ms {
        return refused(StatusCode::FORBIDDEN, "unknown_run");
    }
    if req.headers().contains_key("upgrade") {
        return refused(StatusCode::UPGRADE_REQUIRED, "no_upgrade");
    }
    let Some(address) = address(req.uri(), req.headers(), host) else {
        return refused(StatusCode::MISDIRECTED_REQUEST, "wrong_website");
    };
    let Some(headers) = headers(&address, req.method().as_str(), req.headers(), spec) else {
        return refused(StatusCode::BAD_REQUEST, "bad_request");
    };
    let mut on = shared
        .client
        .request(req.method().clone(), &spec.url)
        .headers(headers);
    if !req.body().is_end_stream() {
        on = on.body(reqwest::Body::wrap(req.into_body()));
    }
    let Ok(answer) = on.send().await else {
        return refused(StatusCode::BAD_GATEWAY, "unreachable");
    };
    let mut answer = Response::<reqwest::Body>::from(answer);
    drop_connection_headers(answer.headers_mut());
    let ending = answer.headers_mut().remove(pieces::HEADER);
    for name in ["set-cookie", "alt-svc"] {
        answer.headers_mut().remove(name);
    }
    match answer.headers().get("x-context-out").map(|v| v.as_bytes()) {
        Some(b"used") => {}
        // Context says "busy" only before the website had anything, so the program may send that one again by itself. A
        // run would otherwise end over a few seconds in which its workspace didn't answer.
        Some(b"refused") if answer.status() == StatusCode::SERVICE_UNAVAILABLE => {}
        Some(b"refused") => dont_retry(answer.headers_mut()),
        // Not Context's own answer: something on the way said it.
        _ => return refused(StatusCode::BAD_GATEWAY, "unreachable"),
    }
    if ending.is_some_and(|v| v == pieces::PIECES) {
        // The program is told no length: this one counts the pieces' lengths too.
        answer.headers_mut().remove("content-length");
        return answer.map(|b| reqwest::Body::wrap(pieces::Pieces::new(b)));
    }
    answer
}

/// The full address of a request made inside a connection opened for `host`: that website, whatever the request says.
fn address(uri: &hyper::Uri, headers: &HeaderMap, host: &str) -> Option<String> {
    let named = headers.get("host")?.to_str().ok()?;
    let named = plain_host(named.strip_suffix(":443").unwrap_or(named))?;
    let path = uri.path_and_query()?.as_str();
    // Not `*` nor a full address, which would run into the website's name or replace it.
    (named == host && uri.host().is_none() && path.starts_with('/'))
        .then(|| format!("https://{host}{path}"))
}

fn refused(status: StatusCode, code: &str) -> Response<reqwest::Body> {
    let mut r = Response::new(reqwest::Body::from(format!("{{\"error\":\"{code}\"}}")));
    *r.status_mut() = status;
    let h = r.headers_mut();
    h.insert("content-type", HeaderValue::from_static("application/json"));
    h.insert("x-context-out", HeaderValue::from_static("refused"));
    dont_retry(h);
    r
}

/// Claude Code would otherwise send some of these again, and the website may already have had the first.
fn dont_retry(h: &mut HeaderMap) {
    h.insert("x-should-retry", HeaderValue::from_static("false"));
}

fn drop_connection_headers(h: &mut HeaderMap) {
    for name in connection_names(h) {
        h.remove(name);
    }
}

/// The headers about one connection: the known ones, and those `Connection` names.
fn connection_names(h: &HeaderMap) -> Vec<String> {
    let named = h
        .get_all("connection")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(','))
        .map(|v| v.trim().to_ascii_lowercase());
    CONNECTION
        .iter()
        .map(|s| s.to_string())
        .chain(named)
        .collect()
}

/// `login-forwarder-wire.md`, version 1.
fn headers(address: &str, method: &str, tools: &HeaderMap, spec: &Spec) -> Option<HeaderMap> {
    let at = now_ms().to_string();
    let nonce = random(16);
    let text = signing_text(spec, method, address, &at, &nonce);
    let mut out = HeaderMap::new();
    let ours = [
        ("authorization", format!("Bearer {}", spec.machine_grant)),
        ("x-context-run", spec.run_id.clone()),
        ("x-context-run-token", spec.run_token.clone()),
        ("x-context-out-token", URL_SAFE_NO_PAD.encode(address)),
        ("x-context-at", at),
        ("x-context-nonce", nonce),
        (pieces::HEADER, pieces::PIECES.to_string()),
        (
            "x-context-signature",
            URL_SAFE_NO_PAD.encode((spec.sign)(text.as_bytes())),
        ),
    ];
    for (name, value) in ours {
        let mut value = HeaderValue::from_str(&value).ok()?;
        value.set_sensitive(true);
        out.insert(name, value);
    }
    let gone = connection_names(tools);
    for (name, value) in tools {
        let name = name.as_str();
        if LEFT_OUT.contains(&name) || gone.iter().any(|g| g == name) {
            continue;
        }
        let name = HeaderName::from_bytes(format!("x-out-{name}").as_bytes()).ok()?;
        out.append(name, value.clone());
    }
    Some(out)
}

fn signing_text(spec: &Spec, method: &str, address: &str, at: &str, nonce: &str) -> String {
    let grant: String = Sha256::digest(spec.run_token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    [
        "context-machine-out:v1",
        &spec.machine_id,
        &spec.run_id,
        method,
        address,
        at,
        nonce,
        &grant,
    ]
    .join("\n")
}

fn random(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    rand::rngs::OsRng.fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(b)
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests;
