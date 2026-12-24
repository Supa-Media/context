//! Asking the live console for a file, with nothing that says who is asking.

use std::future::Future;

pub struct Fetched {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

pub trait Fetch: Sync {
    /// `None` for anything that did not finish, and for a body over `limit` bytes, which must not be read to its end.
    /// Must send no credentials and follow no redirect.
    fn get(&self, url: &str, limit: u64) -> impl Future<Output = Option<Fetched>> + Send;
}

#[cfg(feature = "http")]
pub struct HttpFetch(reqwest::Client);

#[cfg(feature = "http")]
impl HttpFetch {
    /// No cookie store, so there is no credential to send, and no redirects, so bytes are filed under where they came from.
    pub fn new() -> Result<Self, reqwest::Error> {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(60))
            .build()?;
        Ok(Self(client))
    }
}

#[cfg(feature = "http")]
impl Fetch for HttpFetch {
    async fn get(&self, url: &str, limit: u64) -> Option<Fetched> {
        let mut response = self.0.get(url).send().await.ok()?;
        if response.content_length().is_some_and(|n| n > limit) {
            return None;
        }
        let status = response.status().as_u16();
        let headers = response
            .headers()
            .iter()
            .map(|(name, value)| {
                let value = String::from_utf8_lossy(value.as_bytes()).into_owned();
                (name.as_str().to_owned(), value)
            })
            .collect();
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.ok()? {
            if (body.len() + chunk.len()) as u64 > limit {
                return None;
            }
            body.extend_from_slice(&chunk);
        }
        Some(Fetched {
            status,
            headers,
            body,
        })
    }
}
