//! Opening the console from this disk, at the console's own address.
//!
//! The page is then the console in every way that matters to it: its origin,
//! its sign-in and its storage. Only its code comes from `app://console`
//! instead of the network. `context-mirror` makes the document.

use tauri::WebviewWindow;
use url::Url;

/// What the window is built on while it waits for the document.
pub fn blank() -> Url {
    Url::parse("about:blank").expect("a constant")
}

/// Shows `html` as if `address` had answered it. `false` when this system
/// cannot, and the address should be loaded over the network instead.
pub fn show(window: &WebviewWindow, html: String, address: &Url) -> bool {
    let address = address.to_string();
    let (tell, told) = std::sync::mpsc::channel();
    let asked = window.with_webview(move |webview| {
        let _ = tell.send(system::show(&webview, &html, &address));
    });
    // On the main thread, where windows are made, that has already run.
    asked.is_ok() && told.recv().unwrap_or(false)
}

#[cfg(target_os = "macos")]
mod system {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send, sel};
    use objc2_foundation::NSString;
    use tauri::webview::PlatformWebview;

    pub fn show(webview: &PlatformWebview, html: &str, address: &str) -> bool {
        // SAFETY: called on the main thread with the window's live WKWebView.
        // Each selector is WKWebView's own, and the private one is asked for
        // before it is sent.
        unsafe {
            let view: &AnyObject = &*webview.inner().cast();
            let config: Retained<AnyObject> = msg_send![view, configuration];
            let pool: Retained<AnyObject> = msg_send![&*config, processPool];
            // Without this WebKit refuses the scripts as insecure content on a
            // secure page. It has no public name; Linux has one.
            let secure = sel!(_registerURLSchemeAsSecure:);
            let can: bool = msg_send![&*pool, respondsToSelector: secure];
            if !can {
                return false;
            }
            let scheme = NSString::from_str(context_desktop_bridge::origin::MIRROR_SCHEME);
            let _: () = msg_send![&*pool, _registerURLSchemeAsSecure: &*scheme];
            let address = NSString::from_str(address);
            let url: Option<Retained<AnyObject>> =
                msg_send![class!(NSURL), URLWithString: &*address];
            let Some(url) = url else { return false };
            let request: Retained<AnyObject> =
                msg_send![class!(NSURLRequest), requestWithURL: &*url];
            let html = NSString::from_str(html);
            let _: Option<Retained<AnyObject>> =
                msg_send![view, loadSimulatedRequest: &*request, responseHTMLString: &*html];
        }
        true
    }
}

#[cfg(target_os = "linux")]
mod system {
    use tauri::webview::PlatformWebview;
    use webkit2gtk::WebViewExt;

    pub fn show(webview: &PlatformWebview, html: &str, address: &str) -> bool {
        // wry has already registered the scheme as secure here.
        webview
            .inner()
            .load_alternate_html(html, address, Some(address));
        true
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
mod system {
    use tauri::webview::PlatformWebview;

    pub fn show(_: &PlatformWebview, _: &str, _: &str) -> bool {
        false
    }
}
