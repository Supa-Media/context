//! Opening the socket: one gateway, `https` only, the token in one header.

use std::sync::{Arc, OnceLock};
use std::time::Duration;

use rustls::ClientConfig;
use rustls_platform_verifier::BuilderVerifierExt;
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::{AUTHORIZATION, USER_AGENT};
use tokio_tungstenite::tungstenite::http::{HeaderValue, StatusCode, Uri};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Error;
use tokio_tungstenite::{
    connect_async_tls_with_config, Connector, MaybeTlsStream, WebSocketStream,
};

pub type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

const SOCKET_PATH: &str = "/messages/mac/socket";
const DIAL_WAIT: Duration = Duration::from_secs(20);
/// An ask is an op and its few arguments; anything longer is not the gateway's.
const MAX_FRAME: usize = 1024 * 1024;
/// A large note, and what the person saving it may open.
const MAX_NOTE_FRAME: usize = 4 * 1024 * 1024;

/// Why there is no connection, as far as the wait before the next try depends on it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failed {
    SignedOut,
    NotAllowed,
    Unreachable,
}

#[derive(Default)]
pub struct Dialler {
    /// Made once: reading the system's trust is slow.
    tls: OnceLock<Arc<ClientConfig>>,
}

pub struct OwnRoute<'a> {
    pub workspace: &'a str,
    pub machine: &'a str,
    pub share: &'a str,
    /// Which copy this is. One that says so also answers for other people.
    pub server: &'a str,
    /// Percent-encoded: a computer's name is any text, a header is not.
    pub computer: &'a str,
}

impl Dialler {
    pub async fn dial(&self, gateway: &str, token: &str) -> Result<Socket, Failed> {
        let url = socket_url(gateway).ok_or(Failed::Unreachable)?;
        self.open(url, token, &[], MAX_FRAME).await
    }

    /// A workspace kept here, for its owner's other devices and the people it
    /// is shared with. A socket of its own: the messages protocol and job
    /// permissions never accept workspace reads. The gateway takes who is
    /// asking from the credential, never from here.
    pub async fn own_workspace(
        &self,
        gateway: &str,
        token: &str,
        route: OwnRoute<'_>,
    ) -> Result<Socket, Failed> {
        let base = socket_url(gateway).ok_or(Failed::Unreachable)?;
        let url = format!(
            "{}/device-workspace/socket",
            base.strip_suffix(SOCKET_PATH).ok_or(Failed::Unreachable)?
        );
        let headers = [
            ("x-device-access", "own"),
            ("x-workspace-id", route.workspace),
            ("x-device-id", route.machine),
            ("x-share-id", route.share),
            ("x-device-name", route.computer),
            ("x-device-server", route.server),
        ];
        self.open(url, token, &headers, MAX_NOTE_FRAME).await
    }

    async fn open(
        &self,
        url: String,
        token: &str,
        headers: &[(&'static str, &str)],
        largest: usize,
    ) -> Result<Socket, Failed> {
        let tls = match self.tls.get() {
            Some(tls) => tls,
            None => {
                let made = Arc::new(tls().map_err(|_| Failed::Unreachable)?);
                self.tls.get_or_init(|| made)
            }
        };
        let mut request = url.into_client_request().map_err(|_| Failed::Unreachable)?;
        let mut bearer =
            HeaderValue::from_str(&format!("Bearer {token}")).map_err(|_| Failed::SignedOut)?;
        bearer.set_sensitive(true);
        request.headers_mut().insert(AUTHORIZATION, bearer);
        request
            .headers_mut()
            .insert(USER_AGENT, HeaderValue::from_static("Context Desktop"));
        for &(key, value) in headers {
            request.headers_mut().insert(
                key,
                HeaderValue::from_str(value).map_err(|_| Failed::NotAllowed)?,
            );
        }
        let limits = WebSocketConfig {
            max_message_size: Some(largest),
            max_frame_size: Some(largest),
            ..WebSocketConfig::default()
        };
        let dialling = connect_async_tls_with_config(
            request,
            Some(limits),
            true,
            Some(Connector::Rustls(tls.clone())),
        );
        match tokio::time::timeout(DIAL_WAIT, dialling).await {
            Ok(Ok((socket, _))) => Ok(socket),
            Ok(Err(Error::Http(answer))) => Err(match answer.status() {
                StatusCode::UNAUTHORIZED => Failed::SignedOut,
                StatusCode::FORBIDDEN => Failed::NotAllowed,
                _ => Failed::Unreachable,
            }),
            Ok(Err(_)) | Err(_) => Err(Failed::Unreachable),
        }
    }
}

/// `https://host` becomes `wss://host/messages/mac/socket`. Plain `http` is for
/// a gateway on this machine only, which is how the tests run one.
fn socket_url(origin: &str) -> Option<String> {
    let uri: Uri = origin.parse().ok()?;
    let authority = uri.authority()?;
    // A name or a password in the address would be sent, or shown, somewhere.
    if authority.as_str().contains('@') || !matches!(uri.path(), "" | "/") || uri.query().is_some()
    {
        return None;
    }
    let scheme = match uri.scheme_str()? {
        "https" => "wss",
        "http" if matches!(authority.host(), "127.0.0.1" | "localhost" | "[::1]") => "ws",
        _ => return None,
    };
    Some(format!("{scheme}://{authority}{SOCKET_PATH}"))
}

/// The same TLS and the same trust, the system's own, as every other request
/// the app makes (`reqwest`'s `rustls`). The provider is named here because with
/// two in one app rustls' default panics.
fn tls() -> Result<ClientConfig, rustls::Error> {
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    Ok(ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()?
        .with_platform_verifier()?
        .with_no_client_auth())
}

#[cfg(test)]
mod tests {
    use super::socket_url;

    #[test]
    fn only_an_https_origin_or_this_machine_is_dialled() {
        assert_eq!(
            socket_url("https://mcp.example.test/").as_deref(),
            Some("wss://mcp.example.test/messages/mac/socket")
        );
        assert_eq!(
            socket_url("http://127.0.0.1:8787").as_deref(),
            Some("ws://127.0.0.1:8787/messages/mac/socket")
        );
        for refused in [
            "http://mcp.example.test",
            "http://127.0.0.1.example.test",
            "http://localhost.example.test",
            "https://user:pass@mcp.example.test",
            "https://mcp.example.test/other",
            "https://mcp.example.test?x=1",
            "ws://mcp.example.test",
            "file:///etc/hosts",
            "mcp.example.test",
            "",
        ] {
            assert_eq!(socket_url(refused), None, "{refused}");
        }
    }
}
