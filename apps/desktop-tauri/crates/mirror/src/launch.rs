//! Opening the console from this disk when there *is* a network.
//!
//! The kept copy is shown at the live address, so the page keeps its origin,
//! its sign-in and its storage, and its code comes from `app://console`
//! instead of the network. The newest build is then fetched behind it and is
//! what the next launch opens ([`Mirror::refresh`]).

use crate::fetch::{Fetch, Fetched};
use crate::rules::{may_keep, Headers, Pages, MAX_ENTRY_BYTES, MIRROR_ORIGIN};
use crate::snapshot::Saved;
use crate::{now_ms, page, Mirror};
use std::sync::PoisonError;

/// Past this the hosted page is loaded instead. A page left open runs old code
/// against a newer server too, but for days and not for weeks.
const MAX_LAUNCH_AGE_MS: i64 = 7 * 24 * 60 * 60 * 1_000;

/// What a refresh found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refreshed {
    /// The console is the build already here.
    Same,
    /// The live document could not be read, so the copy was left alone.
    Unreachable,
    /// There was a newer build, or no copy yet.
    Fetched(Saved),
}

impl Mirror {
    /// The document to open at the live address, or `None` to load the hosted page.
    ///
    /// The web view must have `app` registered as a secure scheme, or it will
    /// refuse the scripts this names as mixed content.
    pub fn launch_document(&self) -> Option<String> {
        self.launch_document_at(now_ms())
    }

    pub(crate) fn launch_document_at(&self, now_ms: i64) -> Option<String> {
        // Held across the reads, so a refresh cannot swap the files underneath them.
        let manifest = self.manifest.read().unwrap_or_else(PoisonError::into_inner);
        let manifest = manifest.as_deref()?;
        if now_ms - manifest.saved_at_ms() > MAX_LAUNCH_AGE_MS {
            return None;
        }
        let index = manifest.entries.get(&manifest.index)?;
        let document = self.store.read(index)?;
        let mut pages = Pages::new();
        for entry in manifest.entries.values() {
            let style = entry.content_type.starts_with("text/css");
            let early = entry.content_type.contains("font")
                && page::preloads(&String::from_utf8_lossy(&document), &entry.path);
            // Scripts are only named here. Reading their bytes would be the slow part of the launch.
            let body = if entry.path == index.path {
                document.clone()
            } else if style || early {
                self.store.read(entry)?
            } else if self.store.has(entry) {
                Vec::new()
            } else {
                return None;
            };
            pages.insert(entry.path.clone(), (entry.content_type.clone(), body));
        }
        page::from_this_disk(&pages, &index.path, &self.live_origin, MIRROR_ORIGIN)
    }

    /// Fetches the live console if it differs from the copy here. For the next launch: nothing on screen changes.
    pub async fn refresh<F: Fetch>(&self, fetch: &F) -> Refreshed {
        let url = self.live.as_str();
        let Some(live) = fetch.get(url, MAX_ENTRY_BYTES).await else {
            return Refreshed::Unreachable;
        };
        if !self.is_document(&live) {
            return Refreshed::Unreachable;
        }
        let mut unhashed = Vec::new();
        if let Some(manifest) = self.manifest() {
            let index = manifest.entries.get(&manifest.index);
            if index.and_then(|entry| self.store.read(entry)) == Some(live.body) {
                self.touch();
                return Refreshed::Same;
            }
            unhashed.extend(
                manifest
                    .entries
                    .values()
                    .map(|entry| format!("{}{}", self.live_origin, entry.path)),
            );
            // Named by the old document. The new one names its own.
            unhashed.retain(|address| !address.contains("/_expo/static/"));
        }
        Refreshed::Fetched(self.snapshot(fetch, url, &unhashed).await)
    }

    fn is_document(&self, got: &Fetched) -> bool {
        let headers = Headers(&got.headers);
        may_keep(
            &self.live,
            &self.live_origin,
            got.status,
            headers,
            got.body.len() as u64,
        )
        .is_ok()
            && crate::rules::is_html(&headers.joined("content-type"))
    }
}
