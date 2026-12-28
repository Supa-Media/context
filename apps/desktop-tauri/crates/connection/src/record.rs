use std::fmt;

use serde::{Deserialize, Serialize};
use url::Url;

use crate::connection::now_ms;

/// What the keychain holds. The same JSON the Electron app wrote, so its record
/// can be carried over as it is.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionRecord {
    pub endpoint: String,
    pub gateway_base_url: String,
    #[serde(default)]
    pub issuer: String,
    pub client_id: String,
    #[serde(default)]
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub access_token: Option<String>,
    /// Epoch milliseconds.
    #[serde(default)]
    pub expires_at: i64,
    #[serde(default)]
    pub scope: String,
    /// The gateway's own name for the account, once it has said.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
}

impl fmt::Debug for ConnectionRecord {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ConnectionRecord")
            .field("gateway_base_url", &self.gateway_base_url)
            .field("scope", &self.scope)
            .finish_non_exhaustive()
    }
}

impl ConnectionRecord {
    /// `None` for anything that could not be used, including a record with no
    /// token in it or a gateway a credential may not be sent to.
    pub fn parse(raw: &str) -> Option<Self> {
        let mut record: Self = serde_json::from_str(raw).ok()?;
        let held = |token: Option<String>| token.filter(|t| !t.trim().is_empty());
        record.access_token = held(record.access_token);
        record.refresh_token = held(record.refresh_token);
        let usable = !record.client_id.is_empty()
            && credential_url(&record.endpoint).is_some()
            && credential_url(&record.gateway_base_url).is_some()
            && (record.access_token.is_some() || record.refresh_token.is_some());
        usable.then_some(record)
    }

    /// The access token, while it is good.
    pub(crate) fn good_token(&self) -> Option<&str> {
        let good = self.expires_at > now_ms();
        self.access_token.as_deref().filter(|_| good)
    }
}

/// An address a credential may be sent to: `https`, or `http` on loopback.
pub(crate) fn credential_url(value: &str) -> Option<Url> {
    let url = Url::parse(value.trim()).ok()?;
    let local = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    let ok = url.username().is_empty()
        && url.password().is_none()
        && (url.scheme() == "https" || (url.scheme() == "http" && local));
    ok.then_some(url)
}

/// The gateway's origin, from its MCP endpoint.
pub fn gateway_base(endpoint: &str) -> Option<String> {
    Some(credential_url(endpoint)?.origin().ascii_serialization())
}

/// Whether a grant can write a meeting *and* keep it private.
pub fn grant_covers_meetings(scope: &str) -> bool {
    let parts: Vec<&str> = scope
        .split(|c: char| c.is_whitespace() || c == ',')
        .collect();
    let any = |names: &[&str]| parts.iter().any(|part| names.contains(part));
    let everything = any(&["*", "context:*", "context.*", "all"]);
    everything
        || (any(&["context:write", "context.write", "write"])
            && any(&["context:private", "context.private", "private"]))
}
