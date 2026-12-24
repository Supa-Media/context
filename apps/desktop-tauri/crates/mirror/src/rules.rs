//! What may be kept, which origin is trusted, and what a failed load means. Decisions only: no disk, no network.

use std::collections::BTreeMap;
use url::Url;

pub const MIRROR_SCHEME: &str = "app";
pub const MIRROR_ORIGIN: &str = "app://console";
const MIRROR_HOST: &str = "console";

/// Where the page for "there is no copy yet" is served, and the only reserved path.
pub const FAILURE_PATH: &str = "/__offline";

pub(crate) const MAX_ENTRIES: usize = 200;
pub(crate) const MAX_ENTRY_BYTES: u64 = 8_000_000;
pub(crate) const MAX_TOTAL_BYTES: u64 = 64_000_000;
pub(crate) const MAX_AGE_MS: i64 = 30 * 24 * 60 * 60 * 1_000;
/// A clock that moved back further than this makes a copy's age unknowable.
pub(crate) const MAX_FUTURE_MS: i64 = 24 * 60 * 60 * 1_000;

/// Path to content type and bytes.
pub(crate) type Pages = BTreeMap<String, (String, Vec<u8>)>;

/// The content types the console is made of. Everything else is refused.
const TYPES: [&str; 11] = [
    "text/html",
    "text/css",
    "text/plain",
    "text/javascript",
    "application/javascript",
    "application/json",
    "application/manifest+json",
    "application/wasm",
    "image/",
    "font/",
    "application/font-woff",
];

const CREDENTIAL_HEADERS: [&str; 4] = [
    "set-cookie",
    "authorization",
    "www-authenticate",
    "proxy-authenticate",
];

/// Every reason a response is not kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    Origin,
    Status,
    Api,
    Credentialed,
    NoStore,
    PerUser,
    TooBig,
    Type,
}

/// Response headers, in any capitalisation, a name possibly more than once.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Headers<'a>(pub &'a [(String, String)]);

impl Headers<'_> {
    fn has(&self, name: &str) -> bool {
        self.0.iter().any(|(n, _)| n.eq_ignore_ascii_case(name))
    }

    pub fn joined(&self, name: &str) -> String {
        let values: Vec<_> = self
            .0
            .iter()
            .filter(|(n, _)| n.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.to_ascii_lowercase())
            .collect();
        values.join(", ")
    }
}

/// `app://console` spelled out: the URL standard calls a custom scheme's origin opaque, which every check here refuses.
pub(crate) fn origin_of_url(url: &Url) -> String {
    if url.scheme() == MIRROR_SCHEME && url.host_str() == Some(MIRROR_HOST) && url.port().is_none()
    {
        return MIRROR_ORIGIN.to_owned();
    }
    if url.origin().is_tuple() {
        return url.origin().ascii_serialization();
    }
    String::new()
}

/// The origin of an address, or `""` for one that has none. The one place "what origin is this" is answered.
pub fn origin_of(address: &str) -> String {
    Url::parse(address).map_or_else(|_| String::new(), |url| origin_of_url(&url))
}

/// `/api` and what is under it, not whatever starts with those letters.
fn is_api(path: &str) -> bool {
    path == "/api" || path.starts_with("/api/")
}

pub(crate) fn is_html(content_type: &str) -> bool {
    content_type.to_ascii_lowercase().starts_with("text/html")
}

pub(crate) fn path_and_query(url: &Url) -> String {
    match url.query() {
        Some(query) if !query.is_empty() => format!("{}?{query}", url.path()),
        _ => url.path().to_owned(),
    }
}

/// Whether an address is worth asking for at all. The list comes from the page, so it is filtered and never trusted.
pub(crate) fn may_fetch(url: &Url, live_origin: &str) -> bool {
    matches!(url.scheme(), "https" | "http")
        && origin_of_url(url) == live_origin
        && !is_api(url.path())
}

/// Whether a response that was asked for may be written down.
///
/// `Cache-Control: private` is allowed: it permits a single person's cache,
/// which this is, and refusing it once refused the console's own document.
pub(crate) fn may_keep(
    url: &Url,
    live_origin: &str,
    status: u16,
    headers: Headers,
    bytes: u64,
) -> Result<(), Refusal> {
    if origin_of_url(url) != live_origin || live_origin.is_empty() {
        return Err(Refusal::Origin);
    }
    if status != 200 {
        return Err(Refusal::Status);
    }
    if is_api(url.path()) {
        return Err(Refusal::Api);
    }
    if CREDENTIAL_HEADERS.iter().any(|name| headers.has(name)) {
        return Err(Refusal::Credentialed);
    }
    if headers.joined("cache-control").contains("no-store") {
        return Err(Refusal::NoStore);
    }
    let vary = headers.joined("vary");
    if vary.contains("cookie")
        || vary.contains("authorization")
        || vary.split(',').any(|token| token.trim() == "*")
    {
        return Err(Refusal::PerUser);
    }
    if bytes > MAX_ENTRY_BYTES {
        return Err(Refusal::TooBig);
    }
    let content_type = headers.joined("content-type");
    let content_type = content_type.split(';').next().unwrap_or("").trim();
    if !TYPES
        .iter()
        .any(|allowed| content_type.starts_with(allowed))
    {
        return Err(Refusal::Type);
    }
    Ok(())
}

/// The one origin the bridge answers, given the address the window is showing.
///
/// The live console, or the copy served here, never both. `""` answers nobody:
/// any other address, and the failure page, which asks the bridge for nothing.
pub fn pinned_origin(showing: &str, live_origin: &str) -> String {
    let Ok(url) = Url::parse(showing) else {
        return String::new();
    };
    let origin = origin_of_url(&url);
    let pinned = !origin.is_empty()
        && (origin == live_origin || (origin == MIRROR_ORIGIN && url.path() != FAILURE_PATH));
    if pinned {
        origin
    } else {
        String::new()
    }
}

/// Whether the console window may take itself to this address: the live console or its copy, nothing else.
pub fn is_allowed_navigation(target: &str, live_origin: &str) -> bool {
    let origin = origin_of(target);
    !origin.is_empty() && (origin == MIRROR_ORIGIN || origin == live_origin)
}

#[derive(Debug, Clone, Copy)]
pub struct FailedLoad<'a> {
    pub is_main_frame: bool,
    /// Replaced by another navigation, which is what our own fallback looks like from here.
    pub cancelled: bool,
    pub url: &'a str,
    pub live_origin: &'a str,
    pub has_copy: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fallback {
    /// Not the console failing to open: leave the window alone.
    Ignore,
    /// Show the kept copy.
    Copy,
    /// There is none: show the page that says so, with a way to try again.
    FailurePage,
}

pub fn respond_to_failed_load(failure: FailedLoad) -> Fallback {
    let live = !failure.live_origin.is_empty() && origin_of(failure.url) == failure.live_origin;
    if !failure.is_main_frame || failure.cancelled || !live {
        Fallback::Ignore
    } else if failure.has_copy {
        Fallback::Copy
    } else {
        Fallback::FailurePage
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIVE: &str = "https://context.lc";

    fn keep(path: &str, headers: &[(&str, &str)]) -> Result<(), Refusal> {
        keep_at(&format!("{LIVE}{path}"), headers)
    }

    fn keep_at(url: &str, headers: &[(&str, &str)]) -> Result<(), Refusal> {
        let mut all = vec![(
            "Content-Type".to_owned(),
            "text/html; charset=utf-8".to_owned(),
        )];
        for (name, value) in headers {
            all.retain(|(held, _)| !held.eq_ignore_ascii_case(name));
            all.push((name.to_string(), value.to_string()));
        }
        may_keep(&Url::parse(url).unwrap(), LIVE, 200, Headers(&all), 4096)
    }

    #[test]
    fn another_origin_is_never_kept() {
        assert_eq!(keep("/console", &[]), Ok(()));
        for url in [
            "https://cdn.example/app.js",
            "https://context.lc.attacker.invalid/app.js",
            "http://context.lc/app.js",
            "https://context.lc:8443/app.js",
        ] {
            assert_eq!(keep_at(url, &[]), Err(Refusal::Origin), "{url}");
        }
        let nowhere = may_keep(
            &Url::parse("data:text/html,x").unwrap(),
            "",
            200,
            Headers(&[]),
            1,
        );
        assert_eq!(nowhere, Err(Refusal::Origin));
    }

    #[test]
    fn data_is_never_kept() {
        assert_eq!(keep("/api/notes/foo.md", &[]), Err(Refusal::Api));
        assert_eq!(keep("/api", &[]), Err(Refusal::Api));
        assert_eq!(keep("/apiary.js", &[]), Ok(()));
    }

    #[test]
    fn nothing_that_differs_per_person_is_kept() {
        for (header, refusal) in [
            (("set-cookie", "a=b"), Refusal::Credentialed),
            (("SET-COOKIE", ""), Refusal::Credentialed),
            (("Authorization", "Bearer nope"), Refusal::Credentialed),
            (("WWW-Authenticate", "Basic"), Refusal::Credentialed),
            (("cache-control", "private, No-Store"), Refusal::NoStore),
            (("vary", "Cookie, Accept-Encoding"), Refusal::PerUser),
            (("vary", "*"), Refusal::PerUser),
            (("vary", "Accept-Encoding, *"), Refusal::PerUser),
            (("content-type", "text/event-stream"), Refusal::Type),
        ] {
            assert_eq!(keep("/console", &[header]), Err(refusal), "{header:?}");
        }
        assert_eq!(keep("/console", &[("vary", "X-Star*Thing")]), Ok(()));
        // The console's own document was served with exactly this.
        let real = ("cache-control", "must-revalidate, private, max-age=0");
        assert_eq!(keep("/console", &[real]), Ok(()));
    }

    #[test]
    fn one_origin_is_trusted_at_a_time() {
        assert_eq!(pinned_origin("https://context.lc/console", LIVE), LIVE);
        assert_eq!(pinned_origin("app://console/x", LIVE), MIRROR_ORIGIN);
        for nobody in [
            "app://console/__offline",
            "app://elsewhere/",
            "https://attacker.invalid/",
            "about:blank",
            "data:text/html,x",
            "not an address",
        ] {
            assert_eq!(pinned_origin(nobody, LIVE), "", "{nobody}");
        }
        assert_eq!(pinned_origin("https://context.lc/", ""), "");
        assert_eq!(pinned_origin("data:text/html,x", ""), "");
    }

    #[test]
    fn the_window_goes_only_to_the_console_or_its_copy() {
        for (target, allowed) in [
            ("https://context.lc/console/meetings", true),
            ("app://console/console/settings", true),
            ("https://attacker.invalid/console", false),
            ("https://context.lc.attacker.invalid/", false),
            ("file:///etc/passwd", false),
            ("javascript:alert(1)", false),
            ("not an address", false),
        ] {
            assert_eq!(is_allowed_navigation(target, LIVE), allowed, "{target}");
        }
        assert!(!is_allowed_navigation("file:///etc/passwd", ""));
    }

    #[test]
    fn only_the_consoles_own_failure_is_answered() {
        let failed = FailedLoad {
            is_main_frame: true,
            cancelled: false,
            url: "https://context.lc/console",
            live_origin: LIVE,
            has_copy: true,
        };
        assert_eq!(respond_to_failed_load(failed), Fallback::Copy);
        let none = FailedLoad {
            has_copy: false,
            ..failed
        };
        assert_eq!(respond_to_failed_load(none), Fallback::FailurePage);
        for ignored in [
            FailedLoad {
                url: "https://attacker.invalid/",
                ..failed
            },
            FailedLoad {
                is_main_frame: false,
                ..failed
            },
            FailedLoad {
                cancelled: true,
                ..failed
            },
            FailedLoad {
                url: "",
                live_origin: "",
                ..failed
            },
        ] {
            assert_eq!(respond_to_failed_load(ignored), Fallback::Ignore);
        }
    }
}
