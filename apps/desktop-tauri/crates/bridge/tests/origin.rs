//! Each of these is an attack, or the ordinary thing the attack looks like.

use context_desktop_bridge::approval;
use context_desktop_bridge::origin::*;
use url::Url;

fn u(value: &str) -> Url {
    Url::parse(value).unwrap()
}

fn live() -> Url {
    u("https://context.lc/console")
}

#[test]
fn the_console_address_is_https_or_loopback() {
    assert_eq!(console_url(None, true).unwrap(), u(DEFAULT_CONSOLE_URL));
    assert_eq!(console_url(Some("  "), false).unwrap(), u(DEV_CONSOLE_URL));
    assert!(console_url(Some("https://notes.example/x"), true).is_ok());
    assert!(console_url(Some("http://127.0.0.1:4000"), true).is_ok());
    for bad in [
        "http://context.lc/console",
        "http://127.0.0.1.attacker.invalid/",
        "file:///etc/passwd",
        "app://console/",
        "not a url",
    ] {
        assert!(console_url(Some(bad), true).is_err(), "{bad}");
    }
}

#[test]
fn only_the_pinned_page_is_answered() {
    let on_console = u("https://context.lc/console/notes?x=1");
    assert!(is_bridge_sender(Some(&live()), &on_console, &live()));

    // A frame on another site inside our own page.
    for frame in [
        "https://context.lc.attacker.invalid/",
        "https://attacker.invalid/",
        "http://context.lc/",
        "https://context.lc:8443/",
        "https://x.ctxlc.site/",
        "about:blank",
        "data:text/html,x",
        "app://console/",
        "tauri://localhost/",
    ] {
        assert!(
            !is_bridge_sender(Some(&u(frame)), &on_console, &live()),
            "{frame}"
        );
    }
    assert!(!is_bridge_sender(None, &on_console, &live()));

    // Our own window, taken somewhere else by a redirect.
    let elsewhere = u("https://attacker.invalid/console");
    assert!(!is_bridge_sender(Some(&live()), &elsewhere, &live()));
    assert!(!is_bridge_sender(Some(&elsewhere), &elsewhere, &live()));
}

#[test]
fn trust_moves_to_the_saved_copy_and_does_not_widen() {
    let mirror = u("app://console/console/notes");
    assert!(is_bridge_sender(
        Some(&u("app://console/")),
        &mirror,
        &live()
    ));
    assert!(!is_bridge_sender(Some(&live()), &mirror, &live()));
    assert!(!is_bridge_sender(
        Some(&u("app://console/")),
        &u("app://console/__offline"),
        &live()
    ));
    assert_eq!(origin_of(&u("app://attacker/")), None);
}

#[test]
fn a_navigation_goes_to_the_console_or_a_frame_it_embeds() {
    let allowed = [
        "https://context.lc/authorize?request_id=x",
        "app://console/console",
        "https://challenges.cloudflare.com/turnstile",
        "https://a1.ctxlc.site/page",
        "https://open.spotify.com/embed/playlist/x",
        "https://www.instagram.com/reel/AbCdEfGhIjK/embed/",
        "about:srcdoc",
        "blob:https://context.lc/1234",
    ];
    for target in allowed {
        assert!(may_navigate(&u(target), &live(), None), "{target}");
    }
    let refused = [
        "https://attacker.invalid/",
        "https://ctxlc.site.attacker.invalid/",
        "https://evilctxlc.site/",
        "https://open.spotify.com/playlist/x",
        "https://www.instagram.com/reel/AbCdEfGhIjK/",
        "https://www.instagram.com/accounts/login/",
        "https://www.instagram.com.attacker.invalid/reel/AbCdEfGhIjK/embed/",
        "https://open.spotify.com.attacker.invalid/embed/playlist/x",
        "http://context.lc/console",
        "file:///etc/passwd",
        "javascript:alert(1)",
        "blob:https://attacker.invalid/1234",
        "data:text/html,x",
        "http://127.0.0.1:5000/context-hook/callback",
    ];
    for target in refused {
        assert!(!may_navigate(&u(target), &live(), None), "{target}");
    }
    // Allowed to start, because a frame may; refused as the window's own page.
    assert!(!is_console_page(
        &u("https://a1.ctxlc.site/page"),
        &live(),
        None
    ));
    assert!(!is_console_page(
        &u("https://challenges.cloudflare.com/"),
        &live(),
        None
    ));
}

#[test]
fn the_loopback_callback_is_open_only_for_the_connect_in_flight() {
    let authorize = u("https://mcp.context.lc/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A5123%2Fcontext-hook%2Fcallback&state=s");
    let target = approval::target_for(&authorize).unwrap();
    let callback = Some(&target.callback);
    assert!(may_navigate(
        &u("http://127.0.0.1:5123/context-hook/callback?code=c&state=s"),
        &live(),
        callback
    ));
    for bad in [
        "http://127.0.0.1:5124/context-hook/callback?code=c",
        "http://127.0.0.1:5123/other",
        "http://localhost:5123/context-hook/callback",
        "https://127.0.0.1:5123/context-hook/callback",
    ] {
        assert!(!may_navigate(&u(bad), &live(), callback), "{bad}");
    }
}

#[test]
fn an_authorize_address_must_end_on_loopback() {
    for bad in [
        "https://mcp.context.lc/authorize",
        "https://mcp.context.lc/authorize?redirect_uri=https%3A%2F%2Fattacker.invalid%2Fcb",
        "https://mcp.context.lc/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%2Fcb",
        "https://mcp.context.lc/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A5123%2F",
        "http://mcp.context.lc/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A5123%2Fcb",
    ] {
        assert!(approval::target_for(&u(bad)).is_none(), "{bad}");
    }
}

#[test]
fn a_parked_request_is_read_only_from_the_console() {
    let good = u("https://context.lc/authorize?request_id=abcdefghijklmnop");
    assert_eq!(
        approval::parked_request(&good, &live()).as_deref(),
        Some("abcdefghijklmnop")
    );
    for bad in [
        "https://attacker.invalid/authorize?request_id=abcdefghijklmnop",
        "https://context.lc/other?request_id=abcdefghijklmnop",
        "https://context.lc/authorize?request_id=short",
        "https://context.lc/authorize?request_id=abcdefghijklmnop%2F..",
        "https://context.lc/authorize",
    ] {
        assert!(
            approval::parked_request(&u(bad), &live()).is_none(),
            "{bad}"
        );
    }
}

#[test]
fn a_deep_link_picks_a_page_and_never_a_site() {
    let go = |link: &str| deep_link_target(&u(link), &live()).map(|t| t.to_string());
    assert_eq!(
        go("context://console/notes?id=1").as_deref(),
        Some("https://context.lc/console/notes?id=1")
    );
    assert_eq!(
        go("context:///console/notes").as_deref(),
        Some("https://context.lc/console/notes")
    );
    assert_eq!(
        go("context://").as_deref(),
        Some("https://context.lc/console")
    );
    // A host in the link is only ever the first part of a path.
    assert_eq!(
        go("context://attacker.invalid/x").as_deref(),
        Some("https://context.lc/attacker.invalid/x")
    );
    assert_eq!(go("context:////attacker.invalid/x"), None);
    assert_eq!(go("https://context.lc/console"), None);
    assert_eq!(go("context:javascript"), None);
}

#[test]
fn only_web_links_reach_the_system() {
    assert!(is_web_url(&u("https://example.com")));
    for bad in [
        "file:///etc/passwd",
        "ssh://x",
        "x-apple.systempreferences:",
        "javascript:1",
    ] {
        assert!(!is_web_url(&u(bad)), "{bad}");
    }
}
