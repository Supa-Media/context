//! Making the copy, after a load that worked and never on the way to one.

use crate::fetch::Fetch;
use crate::rules::{
    is_html, may_fetch, may_keep, path_and_query, Headers, Pages, MAX_ENTRIES, MAX_ENTRY_BYTES,
    MAX_TOTAL_BYTES,
};
use crate::{now_ms, Mirror};
use std::collections::{HashSet, VecDeque};
use std::sync::{Arc, PoisonError};
use url::Url;

/// Build output whose name changes with its bytes, so a copy by the same name is the same file.
const HASHED: &str = "/_expo/static/";

/// How a snapshot ended. None of these is a reason to disturb the window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Saved {
    /// A new copy is in place: how many files, and how many of them had to be downloaded.
    Copy { files: usize, downloaded: usize },
    /// The console's document could not be kept, so the copy already here was left alone.
    NoDocument,
    /// The disk refused it.
    NotWritten,
}

impl Mirror {
    /// Keeps the console as it is now. `showing` is the window's address and `resources` what the page says it loaded.
    ///
    /// Also follows the build files those files name, so a part of the console
    /// nobody has opened yet still opens with no network.
    pub async fn snapshot<F: Fetch>(
        &self,
        fetch: &F,
        showing: &str,
        resources: &[String],
    ) -> Saved {
        let Some(document) = Url::parse(showing)
            .ok()
            .filter(|url| may_fetch(url, &self.live_origin))
        else {
            return Saved::NoDocument;
        };
        let document = path_and_query(&document);

        let mut asked = HashSet::new();
        let mut waiting = VecDeque::new();
        let mut want = |address: &str, waiting: &mut VecDeque<Url>| {
            let Ok(url) = Url::parse(address) else { return };
            if may_fetch(&url, &self.live_origin)
                && asked.len() < MAX_ENTRIES
                && asked.insert(path_and_query(&url))
            {
                waiting.push_back(url);
            }
        };
        // First, so no cap or budget can leave it out.
        want(showing, &mut waiting);
        for address in resources {
            want(address, &mut waiting);
        }

        let mut pages = Pages::new();
        let mut total = 0;
        let mut downloaded = 0;
        while let Some(url) = waiting.pop_front() {
            let path = path_and_query(&url);
            let (content_type, body) = match self.held(&path) {
                Some(held) => held,
                None => {
                    let Some(got) = fetch.get(url.as_str(), MAX_ENTRY_BYTES).await else {
                        continue;
                    };
                    let headers = Headers(&got.headers);
                    let bytes = got.body.len() as u64;
                    if may_keep(&url, &self.live_origin, got.status, headers, bytes).is_err() {
                        continue;
                    }
                    downloaded += 1;
                    (headers.joined("content-type"), got.body)
                }
            };
            if total + body.len() as u64 > MAX_TOTAL_BYTES {
                continue;
            }
            total += body.len() as u64;
            for name in styles_and_fonts_named_in(&content_type, &body) {
                want(&format!("{}{name}", self.live_origin), &mut waiting);
            }
            if is_html(&content_type) || content_type.contains("javascript") {
                for name in build_files_named_in(&body) {
                    want(&format!("{}{name}", self.live_origin), &mut waiting);
                }
            }
            pages.insert(path, (content_type, body));
        }

        if !pages.get(&document).is_some_and(|(kind, _)| is_html(kind)) {
            return Saved::NoDocument;
        }
        let files = pages.len();
        match self.replace(&document, &pages) {
            Ok(()) => Saved::Copy { files, downloaded },
            Err(_) => Saved::NotWritten,
        }
    }

    /// A build file already here under the same name.
    fn held(&self, path: &str) -> Option<(String, Vec<u8>)> {
        if !path.starts_with(HASHED) {
            return None;
        }
        let manifest = self.manifest()?;
        let entry = manifest.entries.get(&crate::store::key_of(path))?;
        Some((entry.content_type.clone(), self.store.read(entry)?))
    }

    fn replace(&self, document: &str, pages: &Pages) -> std::io::Result<()> {
        // Taken before writing: two snapshots at once must not share the folder being written.
        let mut current = self
            .manifest
            .write()
            .unwrap_or_else(PoisonError::into_inner);
        let made = self.store.prepare(
            &self.app_version,
            &self.live_origin,
            now_ms(),
            document,
            pages,
        )?;
        self.store.swap_in()?;
        *current = Some(Arc::new(made));
        Ok(())
    }
}

/// Every `/_expo/static/….js` or `.css` written in a file.
fn build_files_named_in(body: &[u8]) -> Vec<String> {
    let text = String::from_utf8_lossy(body);
    text.match_indices(HASHED)
        .filter_map(|(at, _)| {
            let name: &str = &text[at..];
            let end = name
                .find(|c: char| !(c.is_ascii_alphanumeric() || "/_.-".contains(c)))
                .unwrap_or(name.len());
            let name = &name[..end];
            let code = name.ends_with(".js") || name.ends_with(".css");
            (code && !name.contains("..")).then(|| name.to_owned())
        })
        .collect()
}

/// The styles a document links and the fonts a style names, so a copy made without asking the page still has them.
fn styles_and_fonts_named_in(content_type: &str, body: &[u8]) -> Vec<String> {
    let (opens, ends): (&[&str], &[&str]) = if is_html(content_type) {
        (&["href=\""], &[".css", ".woff2"])
    } else if content_type.starts_with("text/css") {
        (&["url(\"", "url('", "url("], &[".woff2"])
    } else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(body);
    let mut names = Vec::new();
    for open in opens {
        for (at, _) in text.match_indices(open) {
            let name = &text[at + open.len()..];
            let end = name.find(['"', '\'', ')', '<', ' ']).unwrap_or(name.len());
            let name = &name[..end];
            // One slash: two would name another site.
            if name.starts_with('/')
                && !name.starts_with("//")
                && ends.iter().any(|end| name.ends_with(end))
            {
                names.push(name.to_owned());
            }
        }
    }
    names
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn styles_and_fonts_are_found_on_this_site_only() {
        let html =
            br#"<link href="/a.css"><link href="//evil.example/b.css"><link href="/icon.ico">"#;
        assert_eq!(styles_and_fonts_named_in("text/html", html), ["/a.css"]);
        let css = br#"a{src:url("/a.woff2")}b{src:url(/b.woff2)}c{src:url(https://evil.example/c.woff2)}"#;
        assert_eq!(
            styles_and_fonts_named_in("text/css; charset=utf-8", css),
            ["/a.woff2", "/b.woff2"]
        );
        assert!(styles_and_fonts_named_in("text/javascript", html).is_empty());
    }

    #[test]
    fn build_files_are_found_and_nothing_else_is() {
        let body =
            br#"paths:{"1":"/_expo/static/js/web/MapPage-e07d.js"},x="/_expo/static/css/a.css"
            //# sourceMappingURL=/_expo/static/js/web/entry-64b6.js.map
            "/_expo/static/../../api/x.js" "/other/y.js""#;
        assert_eq!(
            build_files_named_in(body),
            [
                "/_expo/static/js/web/MapPage-e07d.js",
                "/_expo/static/css/a.css"
            ]
        );
    }
}
