//! Which page this shell hosts, and which page may ask it for anything.
//!
//! Ported from `core/shell/console.ts` and `core/shell/mirror.ts`. A compromised
//! page is the threat, so these run here and not only in the preload.

use url::Url;

pub const DEFAULT_CONSOLE_URL: &str = "https://context.lc/console";
/// What `expo start` serves.
pub const DEV_CONSOLE_URL: &str = "http://localhost:8081";

/// The console's saved copy, served from this machine.
pub const MIRROR_SCHEME: &str = "app";
pub const MIRROR_ORIGIN: &str = "app://console";
/// The same place as a Windows web view spells it: WebView2 has no schemes of an
/// app's own, so wry answers this address before the network is asked.
pub const MIRROR_ORIGIN_ON_WINDOWS: &str = "https://app.console";
/// The page that says there is no saved copy. It gets no bridge.
pub const MIRROR_FAILURE_PATH: &str = "/__offline";

/// Pages the console itself embeds in a frame, equal to `frame-src` in the
/// router's content security policy. See [`may_navigate`].
const FRAME_HOSTS: &[&str] = &["challenges.cloudflare.com"];
/// Spotify's player on a designed site page: its embed pages and nothing else there.
const FRAME_PLAYER: (&str, &str) = ("open.spotify.com", "/embed/");
/// An Instagram post on a designed site page: a post's embed page and nothing else there.
const FRAME_POSTS: (&str, &[&str]) = ("www.instagram.com", &["/p/", "/reel/", "/tv/"]);
const FRAME_HOST_SUFFIXES: &[&str] = &[".ctxlc.site"];
/// Services whose embed our own frame draws at once (`KNOWN` in
/// `packages/shared/src/siteDesign/embed.ts`, one row each, held by
/// `tests/origin.rs`): the hosts, then how the path starts. None can be made to
/// look like a page of ours, so one that took the window is only sent back.
const FRAME_EMBEDS: &[(&[&str], &[&str])] = &[
    (
        &["www.youtube.com", "www.youtube-nocookie.com"],
        &["/embed/"],
    ),
    (&["player.vimeo.com"], &["/"]),
    (&["www.tiktok.com"], &["/embed/"]),
    (&["platform.twitter.com"], &["/embed/"]),
    (&["w.soundcloud.com"], &["/player"]),
    (
        &["embed.music.apple.com", "embed.podcasts.apple.com"],
        &["/"],
    ),
    (&["bandcamp.com"], &["/EmbeddedPlayer/"]),
    (&["player.twitch.tv"], &["/"]),
    (&["www.loom.com"], &["/embed/"]),
    (&["fast.wistia.com"], &["/embed/"]),
    (&["www.dailymotion.com"], &["/embed/"]),
    (&["streamable.com"], &["/e/", "/o/"]),
    (&["www.google.com"], &["/maps/", "/maps?"]),
    (&["maps.google.com"], &["/maps?"]),
    (&["www.openstreetmap.org"], &["/export/embed.html"]),
    (&["docs.google.com"], &["/forms/"]),
    (&["calendar.google.com"], &["/calendar/"]),
    (&["calendly.com"], &["/"]),
    (&["www.facebook.com"], &["/plugins/"]),
];

fn is_known_embed(host: &str, url: &Url) -> bool {
    let path = &url[url::Position::BeforePath..];
    FRAME_EMBEDS
        .iter()
        .any(|(hosts, starts)| hosts.contains(&host) && starts.iter().any(|s| path.starts_with(s)))
}

fn is_loopback(url: &Url) -> bool {
    // The parsed host, never a substring: `127.0.0.1.attacker.invalid` is a
    // public name.
    matches!(
        url.host_str(),
        Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
    )
}

/// Where the console comes from. `https`, or `http` on loopback for a dev server.
///
/// `configured` is `CONTEXT_DESKTOP_UI_URL`. A misspelt address is refused,
/// because loading the wrong page is worse than loading none.
pub fn console_url(configured: Option<&str>, packaged: bool) -> Result<Url, String> {
    let configured = configured.unwrap_or("").trim();
    let candidate = match (configured, packaged) {
        ("", true) => DEFAULT_CONSOLE_URL,
        ("", false) => DEV_CONSOLE_URL,
        (value, _) => value,
    };
    let url = Url::parse(candidate)
        .map_err(|_| format!("CONTEXT_DESKTOP_UI_URL is not a URL: {candidate}"))?;
    if url.scheme() == "https" || (url.scheme() == "http" && is_loopback(&url)) {
        return Ok(url);
    }
    Err(format!(
        "the console URL must be https (or http on loopback for a local dev server): {candidate}"
    ))
}

/// The origin as a page would spell its own, or `None` for an opaque one.
///
/// The `url` crate calls `app://console` opaque, because it was never told the
/// scheme has hosts. The webview was, so it is spelled out here.
pub fn origin_of(url: &Url) -> Option<String> {
    spelled_out(url, cfg!(windows))
}

fn spelled_out(url: &Url, windows: bool) -> Option<String> {
    if url.scheme() == MIRROR_SCHEME {
        return (url.host_str() == Some("console") && url.port().is_none())
            .then(|| MIRROR_ORIGIN.to_owned());
    }
    match url.origin() {
        url::Origin::Opaque(_) => None,
        origin => {
            let origin = origin.ascii_serialization();
            let saved = windows && origin == MIRROR_ORIGIN_ON_WINDOWS;
            Some(if saved {
                MIRROR_ORIGIN.to_owned()
            } else {
                origin
            })
        }
    }
}

/// The one origin trusted right now, read from the page the window is showing.
///
/// One at a time: falling back to the saved copy moves the trust and does not
/// widen it.
pub fn pinned_origin(current: &Url, live: &Url) -> Option<String> {
    let origin = origin_of(current)?;
    if Some(&origin) == origin_of(live).as_ref() {
        return Some(origin);
    }
    (origin == MIRROR_ORIGIN && current.path() != MIRROR_FAILURE_PATH).then_some(origin)
}

/// Whether a call may be answered.
///
/// `sender` is the asking frame's own origin, from the request. `current` is
/// what the window is showing. Both must be the pinned origin: the first refuses
/// a frame on another site inside our page, the second refuses our own window
/// after a redirect has taken it somewhere else.
pub fn is_bridge_sender(sender: Option<&Url>, current: &Url, live: &Url) -> bool {
    let Some(pinned) = pinned_origin(current, live) else {
        return false;
    };
    sender.and_then(origin_of).is_some_and(|o| o == pinned)
}

/// Whether the window itself may show this address.
pub fn is_console_page(target: &Url, live: &Url, callback: Option<&Url>) -> bool {
    match origin_of(target) {
        Some(origin) if origin == MIRROR_ORIGIN => true,
        Some(origin) if Some(&origin) == origin_of(live).as_ref() => true,
        _ => crate::approval::is_callback(target, callback),
    }
}

/// Whether a navigation may start, in the window or in a frame inside it.
///
/// WebKit's hook does not say which of the two is asking. So the frames the
/// console embeds are allowed here, and the window is checked again when a page
/// commits: the app sends it back to the console if [`is_console_page`] says no.
/// Until then that page has no bridge, because of [`is_bridge_sender`].
pub fn may_navigate(target: &Url, live: &Url, callback: Option<&Url>) -> bool {
    if is_console_page(target, live, callback) {
        return true;
    }
    match target.scheme() {
        // `about:srcdoc` and `blob:` frames carry the drawing editor and the
        // plugin and page previews. A blob is allowed only from our own origin.
        "about" => true,
        "blob" => target.origin().ascii_serialization() == live.origin().ascii_serialization(),
        "https" => target.host_str().is_some_and(|host| {
            FRAME_HOSTS.contains(&host)
                || is_known_embed(host, target)
                || FRAME_HOST_SUFFIXES.iter().any(|s| host.ends_with(s))
                || (host == FRAME_PLAYER.0 && target.path().starts_with(FRAME_PLAYER.1))
                || (host == FRAME_POSTS.0
                    && target.path().ends_with("/embed/")
                    && FRAME_POSTS.1.iter().any(|p| target.path().starts_with(p)))
        }),
        _ => false,
    }
}

/// Whether a link may be handed to the system. The system acts on `file:` and on
/// every scheme an installed app registered, so this is a list and not a filter.
pub fn is_web_url(url: &Url) -> bool {
    matches!(url.scheme(), "https" | "http")
}

/// A `context://` link, as the console page it opens.
///
/// Only the path and query are kept, joined to the pinned origin: a link can
/// pick a page inside the console and can never pick the site.
pub fn deep_link_target(link: &Url, live: &Url) -> Option<Url> {
    if link.scheme() != "context" {
        return None;
    }
    // `context://console/x` and `context:///console/x` are the same page.
    let path = match link.host_str() {
        None | Some("") if link.cannot_be_a_base() => return None,
        None | Some("") if link.path().is_empty() => "/".to_owned(),
        None | Some("") => link.path().to_owned(),
        Some(host) => format!("/{host}{}", link.path()),
    };
    if !path.starts_with('/') || path.starts_with("//") || path.contains('\\') {
        return None;
    }
    let mut target = live.clone();
    target.set_path(if path == "/" { live.path() } else { &path });
    target.set_query(link.query());
    target.set_fragment(link.fragment());
    (origin_of(&target) == origin_of(live)).then_some(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_windows_spells_the_saved_copy_as_a_web_address() {
        let of = |url: &str, windows| spelled_out(&Url::parse(url).unwrap(), windows);
        let page = "https://app.console/__offline";
        assert_eq!(of(page, true).as_deref(), Some(MIRROR_ORIGIN));
        assert_eq!(of(page, false).as_deref(), Some(MIRROR_ORIGIN_ON_WINDOWS));
        for other in [
            "http://app.console/",
            "https://app.console:8443/",
            "https://app.console.attacker.invalid/",
        ] {
            assert_ne!(of(other, true).as_deref(), Some(MIRROR_ORIGIN), "{other}");
        }
    }
}
