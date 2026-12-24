//! Talking to the gateway: batches and files up, the kept backup down.
//!
//! The credential goes in a header and nowhere else. Nothing the server wrote
//! is passed on, only a [`Problem`] from a closed set, and an answer that is not
//! the contract's JSON (a hotel's sign-in page) is not a success. Redirects are
//! not followed: a text goes to the gateway this Mac is connected to or nowhere.

use reqwest::{header, redirect, Client, Method, StatusCode, Url};
use serde::{Deserialize, Serialize};
use std::future::Future;
use std::time::Duration;
use tokio::sync::watch;

use crate::contract::{
    BACKUP_VERSION, BATCH_ROUTE, FILE_ROUTE, LOG_ROUTE, MAX_BODY_BYTES, MAX_FILE_BYTES, MAX_RECORDS,
};
use crate::records::Record;

/// Below the contract's limit, for the envelope and a server that counts differently.
const BATCH_BYTES: usize = MAX_BODY_BYTES * 85 / 100;
const BATCH_TIMEOUT: Duration = Duration::from_secs(60);
const FILE_TIMEOUT: Duration = Duration::from_secs(120);
/// An acknowledgement is a few bytes.
const MAX_ANSWER: usize = 64 * 1024;
/// A page of the log is at most 4 MiB of characters, which JSON can write as several bytes each.
const MAX_LOG_PAGE: usize = 64 * 1024 * 1024;

/// Everything that can stop a backup or a download, as the console knows it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Problem {
    /// Signed out: the person has to connect again.
    Reconnect,
    NotAllowed,
    NotAvailable,
    Refused,
    Busy,
    Unavailable,
    Offline,
    /// The Mac's own database could not be read.
    Unreadable,
    /// A download only: nothing to read from, a log with no end, a full disk.
    NotConnected,
    TooLong,
    WriteFailed,
}

impl Problem {
    /// Whether trying again by itself can help. The rest wait for the person.
    pub fn passes(self) -> bool {
        matches!(
            self,
            Self::Busy | Self::Unavailable | Self::Offline | Self::Unreadable
        )
    }

    fn of(status: StatusCode) -> Self {
        match status.as_u16() {
            401 => Self::Reconnect,
            403 => Self::NotAllowed,
            404 => Self::NotAvailable,
            400 | 413 | 422 => Self::Refused,
            429 => Self::Busy,
            _ => Self::Unavailable,
        }
    }
}

/// Where a pass sends what it read. [`Session`] is the real one.
pub trait Uplink: Sync {
    fn records(&self, records: &[Record]) -> impl Future<Output = Result<(), Problem>> + Send;
    fn file(
        &self,
        folder: &str,
        id: &str,
        bytes: Vec<u8>,
    ) -> impl Future<Output = Result<(), Problem>> + Send;
}

/// Gives an access token for each request, fresh when one is due.
pub trait Tokens: Send + Sync {
    /// `None` when this Mac is signed out.
    fn token(&self) -> impl Future<Output = Option<String>> + Send;
}

pub fn client() -> reqwest::Result<Client> {
    Client::builder()
        .user_agent("Context Desktop")
        .redirect(redirect::Policy::none())
        .no_proxy()
        .build()
}

/// One pass's connection to one gateway.
pub struct Session<'a, T> {
    client: &'a Client,
    origin: String,
    tokens: &'a T,
    /// Turns true when the backup is switched off, which ends a request under way.
    cancelled: watch::Receiver<bool>,
}

struct Answer {
    status: StatusCode,
    body: Vec<u8>,
}

enum Failed {
    Problem(Problem),
    TooLarge,
}

#[derive(Deserialize)]
struct Kept {
    ok: bool,
}

#[derive(Debug, Deserialize)]
pub struct LogObject {
    pub key: String,
    pub text: String,
}

#[derive(Debug, Deserialize)]
struct LogPage {
    ok: bool,
    objects: Vec<serde_json::Value>,
    // Present and null at the end of the log; absent is not an answer.
    #[serde(deserialize_with = "Option::deserialize")]
    next: Option<String>,
}

impl<'a, T: Tokens> Session<'a, T> {
    /// `None` when `endpoint` is not a URL. Only its origin is used.
    pub fn new(
        client: &'a Client,
        endpoint: &str,
        tokens: &'a T,
        cancelled: watch::Receiver<bool>,
    ) -> Option<Self> {
        let origin = Url::parse(endpoint)
            .ok()
            .filter(Url::has_host)?
            .origin()
            .ascii_serialization();
        Some(Self {
            client,
            origin,
            tokens,
            cancelled,
        })
    }

    async fn send(
        &self,
        method: Method,
        path: &str,
        body: Option<(&'static str, Vec<u8>)>,
        timeout: Duration,
        most: usize,
    ) -> Result<Answer, Failed> {
        let mut cancelled = self.cancelled.clone();
        tokio::select! {
            biased;
            _ = cancelled.wait_for(|cancelled| *cancelled) => Err(Failed::Problem(Problem::Offline)),
            answer = self.exchange(method, path, body, timeout, most) => answer,
        }
    }

    async fn exchange(
        &self,
        method: Method,
        path: &str,
        body: Option<(&'static str, Vec<u8>)>,
        timeout: Duration,
        most: usize,
    ) -> Result<Answer, Failed> {
        let token = self
            .tokens
            .token()
            .await
            .ok_or(Failed::Problem(Problem::Reconnect))?;
        let offline = |_| Failed::Problem(Problem::Offline);
        let mut request = self
            .client
            .request(method, format!("{}{path}", self.origin))
            .bearer_auth(token)
            .timeout(timeout);
        if let Some((kind, bytes)) = body {
            request = request.header(header::CONTENT_TYPE, kind).body(bytes);
        }
        let mut response = request.send().await.map_err(offline)?;
        let status = response.status();
        let mut body = Vec::new();
        // A refusal's words are never read.
        while status.is_success() {
            let Some(chunk) = response.chunk().await.map_err(offline)? else {
                break;
            };
            if body.len() + chunk.len() > most {
                return Err(Failed::TooLarge);
            }
            body.extend_from_slice(&chunk);
        }
        Ok(Answer { status, body })
    }

    async fn post(
        &self,
        path: &str,
        kind: &'static str,
        body: Vec<u8>,
        timeout: Duration,
    ) -> Result<(), Problem> {
        let answer = self
            .send(Method::POST, path, Some((kind, body)), timeout, MAX_ANSWER)
            .await
            .map_err(Failed::problem)?;
        if !answer.status.is_success() {
            return Err(Problem::of(answer.status));
        }
        match serde_json::from_slice(&answer.body) {
            Ok(Kept { ok: true }) => Ok(()),
            _ => Err(Problem::Unavailable),
        }
    }

    /// One page of the kept log after a key, and the key the next page starts after.
    pub async fn log_page(
        &self,
        after: Option<&str>,
    ) -> Result<(Vec<LogObject>, Option<String>), Problem> {
        let query = after
            .map(|key| format!("?after={}", encoded(key)))
            .unwrap_or_default();
        let path = format!("{LOG_ROUTE}{query}");
        let answer = self
            .send(Method::GET, &path, None, BATCH_TIMEOUT, MAX_LOG_PAGE)
            .await
            .map_err(Failed::problem)?;
        if !answer.status.is_success() {
            return Err(Problem::of(answer.status));
        }
        match serde_json::from_slice(&answer.body) {
            Ok(LogPage {
                ok: true,
                objects,
                next,
            }) => Ok((
                objects
                    .into_iter()
                    .filter_map(|object| serde_json::from_value(object).ok())
                    .collect(),
                next,
            )),
            _ => Err(Problem::Unavailable),
        }
    }

    /// One kept file, or `None` when the bucket holds none that could be ours.
    pub async fn kept_file(&self, folder: &str, id: &str) -> Result<Option<Vec<u8>>, Problem> {
        let path = format!("{FILE_ROUTE}/{folder}/{id}");
        match self
            .send(
                Method::GET,
                &path,
                None,
                FILE_TIMEOUT,
                MAX_FILE_BYTES as usize,
            )
            .await
        {
            Ok(answer) if answer.status.is_success() => Ok(Some(answer.body)),
            Ok(answer) if answer.status == StatusCode::NOT_FOUND => Ok(None),
            Ok(answer) => Err(Problem::of(answer.status)),
            Err(Failed::TooLarge) => Ok(None),
            Err(Failed::Problem(problem)) => Err(problem),
        }
    }
}

impl Failed {
    fn problem(self) -> Problem {
        match self {
            Self::Problem(problem) => problem,
            Self::TooLarge => Problem::Unavailable,
        }
    }
}

impl<T: Tokens> Uplink for Session<'_, T> {
    async fn records(&self, records: &[Record]) -> Result<(), Problem> {
        for body in batches(records)? {
            self.post(BATCH_ROUTE, "application/json", body, BATCH_TIMEOUT)
                .await?;
        }
        Ok(())
    }

    async fn file(&self, folder: &str, id: &str, bytes: Vec<u8>) -> Result<(), Problem> {
        if bytes.len() as u64 > MAX_FILE_BYTES {
            return Err(Problem::Refused);
        }
        self.post(
            &format!("{FILE_ROUTE}/{folder}/{id}"),
            "application/octet-stream",
            bytes,
            FILE_TIMEOUT,
        )
        .await
    }
}

/// The bodies to post: each within the contract's count and size.
fn batches(records: &[Record]) -> Result<Vec<Vec<u8>>, Problem> {
    let mut bodies = Vec::new();
    let mut current = Vec::new();
    let mut count = 0;
    for record in records {
        let json = serde_json::to_vec(record).map_err(|_| Problem::Refused)?;
        if count > 0 && (count >= MAX_RECORDS || current.len() + json.len() + 1 > BATCH_BYTES) {
            bodies.push(envelope(&std::mem::take(&mut current)));
            count = 0;
        }
        if count > 0 {
            current.push(b',');
        }
        current.extend(json);
        count += 1;
    }
    if count > 0 {
        bodies.push(envelope(&current));
    }
    Ok(bodies)
}

fn envelope(records: &[u8]) -> Vec<u8> {
    [
        format!(r#"{{"v":{BACKUP_VERSION},"records":["#).as_bytes(),
        records,
        b"]}",
    ]
    .concat()
}

/// `encodeURIComponent`.
fn encoded(text: &str) -> String {
    text.bytes().fold(String::new(), |mut out, byte| {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(char::from(byte));
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
        out
    })
}

#[cfg(test)]
#[path = "gateway_tests.rs"]
mod tests;
