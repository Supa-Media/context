//! The console's files from a folder on this disk, in place of the live site.
//! For measuring a page against the app before it is published. Never in a release.

use std::path::PathBuf;

use context_mirror::{Fetch, Fetched};
use url::Url;

pub struct FolderFetch(pub PathBuf);

impl Fetch for FolderFetch {
    async fn get(&self, url: &str, limit: u64) -> Option<Fetched> {
        let path = Url::parse(url).ok()?.path().to_owned();
        let (file, kind) = match path.rsplit_once('.').map(|(_, ending)| ending) {
            Some("js") => (path.as_str(), "text/javascript"),
            Some("css") => (path.as_str(), "text/css"),
            Some("woff2") => (path.as_str(), "font/woff2"),
            Some("ttf") => (path.as_str(), "font/ttf"),
            Some("png") => (path.as_str(), "image/png"),
            Some("svg") => (path.as_str(), "image/svg+xml"),
            Some("wasm") => (path.as_str(), "application/wasm"),
            Some(_) => return None,
            None => ("/index.html", "text/html; charset=utf-8"),
        };
        let file = self.0.join(file.trim_start_matches('/'));
        let body = std::fs::read(file).ok()?;
        (body.len() as u64 <= limit).then(|| Fetched {
            status: 200,
            headers: vec![("content-type".into(), kind.into())],
            body,
        })
    }
}
