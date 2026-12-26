//! The websites of a run's network rule, opened: what a run asks for inside a connection is for the website the
//! connection was opened for, or it goes no further.
//!
//! One address can answer for thousands of websites. It goes by the name in the connection's first message, and some go
//! by the `Host` of each request instead. A rule that read only the CONNECT could be walked around with either. So the
//! connection ends here, a new one is made to that website by its own name, and every request is read before it goes on.
//! Nothing is logged or kept, as in the rest of the forwarder, and nothing is added.

use super::{plain_host, say, Authority, PATIENCE};
use http_body_util::{Either, Full};
use hyper::body::{Bytes, Incoming};
use hyper::client::conn::http1 as to;
use hyper::header::HeaderMap;
use hyper::{Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use rustls::pki_types::ServerName;
use std::io;
use std::sync::Arc;
use tokio::net::TcpStream;
use tokio::sync::Mutex;
use tokio::task::JoinSet;
use tokio_rustls::TlsConnector;

pub struct Inside {
    authority: Authority,
    website: TlsConnector,
}

type Answer = Response<Either<Incoming, Full<Bytes>>>;

impl Inside {
    /// Websites prove who they are to this computer's own list of authorities: a run can't look past here.
    pub fn new(authority: Authority) -> io::Result<Self> {
        let mut roots = rustls::RootCertStore::empty();
        roots.add_parsable_certificates(rustls_native_certs::load_native_certs().certs);
        let website = trusting(roots)?;
        Ok(Self { authority, website })
    }

    /// One connection the program asked for, and one to the website.
    pub async fn serve(&self, mut program: TcpStream, website: TcpStream, host: &str, port: u16) {
        let opened = tokio::time::timeout(PATIENCE, self.website(website, host)).await;
        let (Ok(Some((send, going))), Ok(ours)) =
            (opened, self.authority.acceptor(vec![host.to_string()]))
        else {
            return say(&mut program, "502 Bad Gateway").await;
        };
        say(&mut program, "200 Connection established").await;
        let Ok(Ok(program)) = tokio::time::timeout(PATIENCE, ours.accept(program)).await else {
            return;
        };
        // Ends with the program's side, whichever way that ends.
        let mut there = JoinSet::new();
        there.spawn(going);
        let send = Arc::new(Mutex::new(send));
        let service = hyper::service::service_fn(move |req: Request<Incoming>| {
            let (send, host) = (send.clone(), host.to_string());
            async move {
                if let Some((status, code)) = wrong(&req, &host, port) {
                    return Ok(refused(status, code));
                }
                // Gone is gone: this connection ends too, and the program opens another.
                let answer = send.lock().await.send_request(req).await?;
                Ok::<Answer, hyper::Error>(answer.map(Either::Left))
            }
        });
        let mut here = std::pin::pin!(hyper::server::conn::http1::Builder::new()
            .serve_connection(TokioIo::new(program), service));
        tokio::select! {
            _ = here.as_mut() => return,
            _ = there.join_next() => {}
        }
        // The website has closed its side. So does this one, after the answer it is in the middle of: a program that
        // kept it open would lose its next request.
        here.as_mut().graceful_shutdown();
        let _ = here.await;
    }

    async fn website(
        &self,
        website: TcpStream,
        host: &str,
    ) -> Option<(
        to::SendRequest<Incoming>,
        impl std::future::Future<Output = ()> + Send + 'static,
    )> {
        let name = ServerName::try_from(host.to_string()).ok()?;
        let website = self.website.connect(name, website).await.ok()?;
        let (send, going) = to::handshake(TokioIo::new(website)).await.ok()?;
        let going = async move {
            let _ = going.await;
        };
        Some((send, going))
    }
}

fn trusting(roots: rustls::RootCertStore) -> io::Result<TlsConnector> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(io::Error::other)?
        .with_root_certificates(roots)
        .with_no_client_auth();
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(TlsConnector::from(Arc::new(config)))
}

/// Why a request goes no further: it is not for this website. Where one ends and the next begins is hyper's to say, and
/// it writes each anew for the website, so the two can't disagree.
fn wrong(req: &Request<Incoming>, host: &str, port: u16) -> Option<(StatusCode, &'static str)> {
    let headers = req.headers();
    // What comes after a change of protocol is not read here.
    if headers.contains_key("upgrade") {
        return Some((StatusCode::UPGRADE_REQUIRED, "no_upgrade"));
    }
    let path = req.uri().path_and_query().map(|p| p.as_str());
    // Not `*` nor a full address, which has a name of its own.
    let plain = req.uri().host().is_none() && path.is_some_and(|p| p.starts_with('/'));
    let named = named(headers).is_some_and(|(name, at)| name == host && at.unwrap_or(443) == port);
    (!plain || !named).then_some((StatusCode::MISDIRECTED_REQUEST, "wrong_website"))
}

/// The one website a request says it is for, and its port when it says one.
fn named(headers: &HeaderMap) -> Option<(String, Option<u16>)> {
    let mut all = headers.get_all("host").iter();
    let (Some(one), None) = (all.next(), all.next()) else {
        return None;
    };
    let one = one.to_str().ok()?;
    match one.split_once(':') {
        Some((name, port)) => Some((plain_host(name)?, Some(port.parse().ok()?))),
        None => Some((plain_host(one)?, None)),
    }
}

fn refused(status: StatusCode, code: &str) -> Answer {
    let body = Full::from(format!("{{\"error\":\"{code}\"}}"));
    Response::builder()
        .status(status)
        .header("content-type", "application/json")
        .header("connection", "close")
        .body(Either::Right(body))
        .expect("a plain answer")
}

#[cfg(test)]
mod tests;
