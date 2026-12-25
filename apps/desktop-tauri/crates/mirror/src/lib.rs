//! The offline mirror: the last good load of the hosted console, kept on this machine.
//!
//! The console is served from a URL, so with no network there is no console.
//! After each good load this crate fetches what the page loaded once more,
//! without credentials, and keeps it; a load that fails is answered from here.
//!
//! What may be kept is a closed list of refusals (`rules`): nothing from
//! another origin, nothing under `/api`, nothing that carries a credential or
//! differs per person. The copy is disposable, so anything doubtful is deleted
//! rather than repaired. The reasoning is in
//! `docs/decisions/desktop/offline-and-releases.md`.
//!
//! Nothing here depends on Tauri.

mod fetch;
mod launch;
mod page;
mod rules;
mod snapshot;
mod store;

#[cfg(feature = "http")]
pub use fetch::HttpFetch;
pub use fetch::{Fetch, Fetched};
pub use launch::Refreshed;
pub use page::{failure_page, OFFLINE_NOTICE_ID};
pub use rules::{
    is_allowed_navigation, origin_of, pinned_origin, respond_to_failed_load, FailedLoad, Fallback,
    Refusal, FAILURE_PATH, MIRROR_ORIGIN, MIRROR_SCHEME,
};
pub use snapshot::Saved;

use rules::Pages;
use std::path::Path;
use std::sync::{Arc, PoisonError, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};
use store::{Manifest, Store};

/// The console's own copy, for one live address and one version of the app.
pub struct Mirror {
    live: url::Url,
    live_origin: String,
    app_version: String,
    store: Store,
    /// `None` until a usable copy is found or made. Held for writing while a new copy is swapped in.
    manifest: RwLock<Option<Arc<Manifest>>>,
}

/// What to answer an `app://console` request with. Always sent with `Cache-Control: no-store`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Response {
    pub status: u16,
    pub content_type: String,
    pub body: Vec<u8>,
}

impl Response {
    fn not_found() -> Self {
        Self {
            status: 404,
            content_type: "text/plain".into(),
            body: Vec::new(),
        }
    }

    fn html(html: String) -> Self {
        Self {
            status: 200,
            content_type: "text/html; charset=utf-8".into(),
            body: html.into_bytes(),
        }
    }
}

impl Mirror {
    /// Opens the copy under `user_data`, deleting one this app must not show. `None` when `live_url` is not a web address.
    pub fn open(user_data: &Path, live_url: &str, app_version: &str) -> Option<Self> {
        let live = url::Url::parse(live_url).ok()?;
        if !matches!(live.scheme(), "https" | "http") {
            return None;
        }
        let live_origin = live.origin().ascii_serialization();
        let store = Store::new(user_data);
        let manifest = store.load(app_version, &live_origin, now_ms());
        Some(Self {
            live,
            live_origin,
            app_version: app_version.to_owned(),
            store,
            manifest: RwLock::new(manifest.map(Arc::new)),
        })
    }

    pub fn live_origin(&self) -> &str {
        &self.live_origin
    }

    pub fn has_copy(&self) -> bool {
        self.manifest().is_some()
    }

    fn manifest(&self) -> Option<Arc<Manifest>> {
        self.manifest
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// Answers one `app://console` request. `reason` is the last failure, for the page shown when there is no copy.
    pub fn respond(&self, request_url: &str, accept: &str, reason: &str) -> Response {
        let Some(url) = url::Url::parse(request_url)
            .ok()
            .filter(|url| rules::origin_of_url(url) == MIRROR_ORIGIN)
        else {
            return Response::not_found();
        };
        if url.path() == FAILURE_PATH {
            return Response::html(failure_page(self.live.as_str(), reason));
        }
        // Held across the read, so a new copy is not swapped in between choosing a file and opening it.
        let manifest = self.manifest.read().unwrap_or_else(PoisonError::into_inner);
        let Some(manifest) = manifest.as_deref() else {
            return Response::not_found();
        };
        let Some((entry, body)) = manifest
            .entry_for(&url, accept)
            .and_then(|entry| Some((entry, self.store.read(entry)?)))
        else {
            return Response::not_found();
        };
        if rules::is_html(&entry.content_type) {
            let html = String::from_utf8_lossy(&body);
            return Response::html(page::with_notice(&html, self.live.as_str()));
        }
        Response {
            status: 200,
            content_type: entry.content_type.clone(),
            body,
        }
    }

    /// The whole console as one document that asks the network for nothing.
    ///
    /// For showing at the live address itself, with the web view told where it
    /// came from (`loadSimulatedRequest` on macOS, `load_alternate_html` on
    /// Linux). The page then keeps its own origin, and with it the sign-in and
    /// everything else in its storage, which `app://console` cannot see.
    pub fn offline_document(&self) -> Option<String> {
        let manifest = self.manifest.read().unwrap_or_else(PoisonError::into_inner);
        let manifest = manifest.as_deref()?;
        let mut pages = Pages::new();
        for entry in manifest.entries.values() {
            // One missing file is one part of the console that will not open. The document is not optional.
            if let Some(body) = self.store.read(entry) {
                pages.insert(entry.path.clone(), (entry.content_type.clone(), body));
            }
        }
        let index = &manifest.entries.get(&manifest.index)?.path;
        page::self_contained(&pages, index, self.live.as_str())
    }

    /// Deletes the copy. The next good load makes it again.
    pub fn clear(&self) {
        let mut manifest = self
            .manifest
            .write()
            .unwrap_or_else(PoisonError::into_inner);
        *manifest = None;
        self.store.clear();
    }
}

impl Mirror {
    /// The copy is still the live build, so its age starts again.
    fn touch(&self) {
        let mut manifest = self
            .manifest
            .write()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some(current) = manifest.as_deref() {
            if let Ok(touched) = self.store.touch(current, now_ms()) {
                *manifest = Some(Arc::new(touched));
            }
        }
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}
