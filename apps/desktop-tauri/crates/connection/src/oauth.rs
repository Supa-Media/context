use std::collections::HashMap;
use std::time::Duration;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::{rngs::OsRng, RngCore};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use url::Url;

use crate::connection::now_ms;
use crate::record::{credential_url, gateway_base, ConnectionRecord};
use crate::{SCOPE, SOFTWARE_ID};

/// The path the gateway knows a loopback callback by, shared with the CLI.
const LOOPBACK_PATH: &str = "/context-hook/callback";
const REFRESH_SKEW_SECONDS: i64 = 60;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const APPROVAL_TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// A browser's callback request, with room to spare.
const MAX_REQUEST: usize = 16 * 1024;

/// Every message is a sentence a person can read. None carries a token, a code
/// or an address the server chose.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum OAuthError {
    #[error("That address must be https, or a loopback address for a local gateway.")]
    Endpoint,
    #[error("The gateway could not be reached.")]
    Unreachable,
    #[error("The gateway did not describe how to connect to it.")]
    Metadata,
    #[error("The gateway would not register this machine.")]
    Registration,
    #[error("This machine could not wait for the approval.")]
    Listener,
    #[error("The approval took too long, so nothing was saved.")]
    TimedOut,
    #[error("The approval was refused.")]
    Refused,
    #[error("The approval came back wrong, so nothing was saved.")]
    State,
    #[error("The gateway refused this machine's credential.")]
    Grant { fatal: bool },
}

impl OAuthError {
    /// The grant is gone, as opposed to the network being down.
    pub fn is_fatal(&self) -> bool {
        matches!(self, Self::Grant { fatal: true })
    }
}

struct Discovery {
    issuer: String,
    resource: String,
    authorization: Url,
    token: Url,
    registration: Option<Url>,
}

#[derive(Clone)]
pub struct Connector {
    http: reqwest::Client,
}

/// An approval the person has been asked for.
pub struct Pending {
    pub authorize: Url,
    listener: TcpListener,
    state: String,
    verifier: String,
    redirect: String,
    client_id: String,
    discovery: Discovery,
    endpoint: String,
}

impl Default for Connector {
    fn default() -> Self {
        Self::new()
    }
}

impl Connector {
    pub fn new() -> Self {
        // Redirects are refused, so a token request cannot be sent on elsewhere.
        let http = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("the HTTP client has no settings that can fail");
        Self { http }
    }

    /// Register this machine and start listening. Nothing is asked of the person
    /// until the caller opens [`Pending::authorize`].
    pub async fn begin(&self, endpoint: &str, machine: &str) -> Result<Pending, OAuthError> {
        self.begin_with(endpoint, machine, SCOPE).await
    }

    /// The same, for a grant that is asked for with other scopes.
    pub async fn begin_with(
        &self,
        endpoint: &str,
        machine: &str,
        scope: &str,
    ) -> Result<Pending, OAuthError> {
        let endpoint = credential_url(endpoint).ok_or(OAuthError::Endpoint)?;
        let discovery = self.discover(&endpoint).await?;
        let client_id = self.register(&discovery, machine, scope).await?;
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|_| OAuthError::Listener)?;
        let port = listener
            .local_addr()
            .map_err(|_| OAuthError::Listener)?
            .port();
        let redirect = format!("http://127.0.0.1:{port}{LOOPBACK_PATH}");
        let (verifier, state) = (random(64), random(24));
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(&verifier));

        let mut authorize = discovery.authorization.clone();
        authorize
            .query_pairs_mut()
            .append_pair("response_type", "code")
            .append_pair("client_id", &client_id)
            .append_pair("redirect_uri", &redirect)
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256")
            .append_pair("state", &state)
            .append_pair("scope", scope)
            .append_pair("resource", &discovery.resource);
        Ok(Pending {
            authorize,
            listener,
            state,
            verifier,
            redirect,
            client_id,
            discovery,
            endpoint: endpoint.to_string(),
        })
    }

    /// Wait for the browser to come back, then trade the code for tokens.
    pub async fn finish(&self, pending: Pending) -> Result<ConnectionRecord, OAuthError> {
        let query = tokio::time::timeout(APPROVAL_TIMEOUT, callback(&pending.listener))
            .await
            .map_err(|_| OAuthError::TimedOut)??;
        self.trade(pending, query).await
    }

    /// The same, when the address the approval ends at was handed over some other way: nobody's browser is on this
    /// computer. The code in it is worth nothing without the verifier `pending` holds.
    pub async fn finish_at(
        &self,
        pending: Pending,
        answer: &str,
    ) -> Result<ConnectionRecord, OAuthError> {
        let answer = Url::parse(answer).map_err(|_| OAuthError::State)?;
        let mut asked = answer.clone();
        asked.set_query(None);
        asked.set_fragment(None);
        if asked.as_str() != pending.redirect {
            return Err(OAuthError::State);
        }
        self.trade(pending, answer.query_pairs().into_owned().collect())
            .await
    }

    async fn trade(
        &self,
        pending: Pending,
        query: HashMap<String, String>,
    ) -> Result<ConnectionRecord, OAuthError> {
        // The state first: an answer to some other question says nothing, not
        // even that this one was refused.
        if !same(
            &pending.state,
            query.get("state").map_or("", String::as_str),
        ) {
            return Err(OAuthError::State);
        }
        if query.contains_key("error") {
            return Err(OAuthError::Refused);
        }
        let code = query
            .get("code")
            .filter(|code| !code.is_empty())
            .ok_or(OAuthError::State)?;
        let mut record = ConnectionRecord {
            gateway_base_url: gateway_base(&pending.endpoint).ok_or(OAuthError::Endpoint)?,
            endpoint: pending.endpoint,
            issuer: pending.discovery.issuer.clone(),
            client_id: pending.client_id.clone(),
            refresh_token: None,
            access_token: None,
            expires_at: 0,
            scope: String::new(),
            account: None,
        };
        let form = [
            ("grant_type", "authorization_code"),
            ("code", code),
            ("client_id", &pending.client_id),
            ("code_verifier", &pending.verifier),
            ("redirect_uri", &pending.redirect),
            ("resource", &pending.discovery.resource),
        ];
        self.tokens(&pending.discovery, &form, &mut record).await?;
        Ok(record)
    }

    pub async fn refresh(&self, record: &ConnectionRecord) -> Result<ConnectionRecord, OAuthError> {
        let Some(refresh_token) = record.refresh_token.as_deref() else {
            return Err(OAuthError::Grant { fatal: true });
        };
        let endpoint = credential_url(&record.endpoint).ok_or(OAuthError::Endpoint)?;
        let discovery = self.discover(&endpoint).await?;
        let mut next = record.clone();
        let form = [
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token),
            ("client_id", &record.client_id),
            ("resource", &discovery.resource),
        ];
        self.tokens(&discovery, &form, &mut next).await?;
        Ok(next)
    }

    /// Where the control plane sends a browser that opens this address, without
    /// opening it. Used to learn the id of a request the console can approve.
    pub async fn redirect_of(&self, authorize: &Url) -> Option<(u16, Url)> {
        let response = self.http.get(authorize.clone()).send().await.ok()?;
        let location = response.headers().get("location")?.to_str().ok()?;
        Some((response.status().as_u16(), authorize.join(location).ok()?))
    }

    async fn json(&self, url: Url) -> Option<Value> {
        let response = self.http.get(url).send().await.ok()?;
        if !response.status().is_success() {
            return None;
        }
        response.json().await.ok()
    }

    async fn discover(&self, endpoint: &Url) -> Result<Discovery, OAuthError> {
        let path = endpoint.path().trim_end_matches('/');
        let well_known = "/.well-known/oauth-protected-resource";
        let mut issuer = endpoint.clone();
        let mut resource = endpoint.to_string();
        for candidate in [format!("{well_known}{path}"), well_known.to_owned()] {
            let url = endpoint
                .join(&candidate)
                .map_err(|_| OAuthError::Endpoint)?;
            let Some(body) = self.json(url).await else {
                continue;
            };
            if let Some(name) = body["resource"].as_str() {
                resource = name.to_owned();
            }
            if let Some(server) = body["authorization_servers"][0].as_str() {
                issuer = credential_url(server).ok_or(OAuthError::Metadata)?;
            }
            break;
        }
        let url = issuer
            .join("/.well-known/oauth-authorization-server")
            .map_err(|_| OAuthError::Metadata)?;
        let response = self
            .http
            .get(url)
            .send()
            .await
            .map_err(|_| OAuthError::Unreachable)?;
        if response.status().is_server_error() {
            return Err(OAuthError::Unreachable);
        }
        let metadata: Value = response.json().await.map_err(|_| OAuthError::Metadata)?;
        let address = |key: &str| match metadata[key].as_str() {
            Some(value) => credential_url(value).map(Some).ok_or(OAuthError::Metadata),
            None => Ok(None),
        };
        Ok(Discovery {
            issuer: issuer.origin().ascii_serialization(),
            resource,
            authorization: address("authorization_endpoint")?.ok_or(OAuthError::Metadata)?,
            token: address("token_endpoint")?.ok_or(OAuthError::Metadata)?,
            registration: address("registration_endpoint")?,
        })
    }

    /// Gives the grant back, so it works nowhere from now on. Best effort: forgetting it here is what counts.
    pub async fn revoke(&self, record: &ConnectionRecord) {
        let Some(token) = record
            .refresh_token
            .as_deref()
            .or(record.access_token.as_deref())
        else {
            return;
        };
        let Ok(url) = Url::parse(&format!("{}/oauth/revoke", record.gateway_base_url)) else {
            return;
        };
        let form = [("token", token), ("client_id", &record.client_id)];
        let _ = self.http.post(url).form(&form).send().await;
    }

    async fn register(
        &self,
        discovery: &Discovery,
        machine: &str,
        scope: &str,
    ) -> Result<String, OAuthError> {
        let url = discovery
            .registration
            .clone()
            .ok_or(OAuthError::Registration)?;
        let body = json!({
            "client_name": format!("Context on {machine}"),
            "redirect_uris": [format!("http://127.0.0.1{LOOPBACK_PATH}")],
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
            "scope": scope,
            "software_id": SOFTWARE_ID,
        });
        let response = self
            .http
            .post(url)
            .json(&body)
            .send()
            .await
            .map_err(|_| OAuthError::Unreachable)?;
        if !response.status().is_success() {
            return Err(OAuthError::Registration);
        }
        let answer: Value = response
            .json()
            .await
            .map_err(|_| OAuthError::Registration)?;
        answer["client_id"]
            .as_str()
            .filter(|id| !id.is_empty())
            .map(str::to_owned)
            .ok_or(OAuthError::Registration)
    }

    async fn tokens(
        &self,
        discovery: &Discovery,
        form: &[(&str, &str)],
        record: &mut ConnectionRecord,
    ) -> Result<(), OAuthError> {
        let response = self
            .http
            .post(discovery.token.clone())
            .form(form)
            .send()
            .await
            .map_err(|_| OAuthError::Unreachable)?;
        let ok = response.status().is_success();
        let body: Value = response.json().await.unwrap_or(Value::Null);
        let access = body["access_token"].as_str().filter(|t| !t.is_empty());
        let (true, Some(access)) = (ok, access) else {
            // Only these say the grant itself is gone. A 500 or a page from a
            // hotel's wifi must not throw a working credential away.
            let fatal = matches!(
                body["error"].as_str(),
                Some("invalid_grant" | "invalid_client" | "unauthorized_client" | "invalid_scope")
            );
            return Err(OAuthError::Grant { fatal });
        };
        record.access_token = Some(access.to_owned());
        if let Some(refresh) = body["refresh_token"].as_str().filter(|t| !t.is_empty()) {
            record.refresh_token = Some(refresh.to_owned());
        }
        let lifetime = body["expires_in"].as_i64().unwrap_or(3600);
        record.expires_at = now_ms() + (lifetime - REFRESH_SKEW_SECONDS).max(0) * 1000;
        if let Some(scope) = body["scope"].as_str().filter(|s| !s.is_empty()) {
            record.scope = scope.to_owned();
        }
        // A gateway that does not say leaves what an earlier answer said.
        if let Some(account) = body["account"].as_str().filter(|a| !a.is_empty()) {
            record.account = Some(account.to_owned());
        }
        Ok(())
    }
}

fn random(bytes: usize) -> String {
    let mut buffer = vec![0; bytes];
    OsRng.fill_bytes(&mut buffer);
    URL_SAFE_NO_PAD.encode(buffer)
}

/// Compared through a hash, so how long it takes says nothing about where the
/// two first differ.
fn same(expected: &str, presented: &str) -> bool {
    Sha256::digest(expected) == Sha256::digest(presented)
}

/// The first request to the callback path, as its query. Anything else that
/// finds the port is answered 404 and changes nothing.
async fn callback(listener: &TcpListener) -> Result<HashMap<String, String>, OAuthError> {
    loop {
        let (mut stream, _) = listener.accept().await.map_err(|_| OAuthError::Listener)?;
        // One slow connection must not hold the port.
        let read = tokio::time::timeout(Duration::from_secs(5), request_target(&mut stream)).await;
        let target = read
            .ok()
            .flatten()
            .and_then(|path| Url::parse(&format!("http://127.0.0.1{path}")).ok())
            .filter(|url| url.path() == LOOPBACK_PATH);
        let Some(url) = target else {
            respond(&mut stream, "404 Not Found", "").await;
            continue;
        };
        let query: HashMap<String, String> = url.query_pairs().into_owned().collect();
        let words = if query.contains_key("error") {
            "<h1>Not connected</h1><p>The approval was refused. You can close this tab.</p>"
        } else {
            "<h1>Connected to Context</h1><p>You can close this tab and go back to the app.</p>"
        };
        respond(&mut stream, "200 OK", words).await;
        return Ok(query);
    }
}

async fn request_target(stream: &mut TcpStream) -> Option<String> {
    let mut buffer = Vec::new();
    let mut chunk = [0; 2048];
    while !buffer.windows(4).any(|w| w == b"\r\n\r\n") {
        let read = stream.read(&mut chunk).await.ok()?;
        if read == 0 || buffer.len() + read > MAX_REQUEST {
            return None;
        }
        buffer.extend_from_slice(&chunk[..read]);
    }
    let head = String::from_utf8(buffer).ok()?;
    let mut first = head.lines().next()?.split(' ');
    (first.next()? == "GET").then_some(())?;
    first.next().map(str::to_owned)
}

async fn respond(stream: &mut TcpStream, status: &str, words: &str) {
    let body = format!(
        "<!doctype html><meta charset=\"utf-8\"><title>Context</title><body style=\"font:15px system-ui;padding:3rem;max-width:32rem\">{words}</body>"
    );
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nReferrer-Policy: no-referrer\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes()).await;
    let _ = stream.write_all(body.as_bytes()).await;
    let _ = stream.shutdown().await;
}
