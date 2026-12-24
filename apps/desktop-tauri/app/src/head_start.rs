//! Starting the page's process before there is a window to show it in.
//!
//! WebKit draws a page in a process of its own, and that process takes longer
//! to start than everything this app does. Left alone, WebKit starts it at the
//! window's first navigation, after AppKit has finished launching. Asked here,
//! it starts beside AppKit instead of behind it, and the window's first page
//! takes the process that is already there.
//!
//! `docs/decisions/desktop/launch-speed.md` has the measurements.

#[cfg(target_os = "macos")]
pub use system::{begin, take};

#[cfg(target_os = "macos")]
mod system {
    use std::cell::Cell;

    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, sel, ClassType, MainThreadMarker};
    use objc2_foundation::NSUUID;
    use objc2_web_kit::{WKWebViewConfiguration, WKWebsiteDataStore};

    use crate::flags::Flags;
    use crate::shell::folder_id;

    thread_local! {
        static BEGUN: Cell<Option<Retained<WKWebViewConfiguration>>> = const { Cell::new(None) };
    }

    /// After Tauri has made its own `NSApplication`, which has to be the first,
    /// and before the event loop, where launching begins.
    pub fn begin(flags: &Flags) {
        // To time a launch with and without it. Never in a release.
        #[cfg(debug_assertions)]
        if std::env::var_os("CONTEXT_DESKTOP_NO_HEAD_START").is_some() {
            return;
        }
        let Some(thread) = MainThreadMarker::new() else {
            return;
        };
        // SAFETY: on the main thread. The private selector takes nothing,
        // answers nothing, and is asked for before it is sent; without it the
        // process starts when it always did.
        unsafe {
            let config = WKWebViewConfiguration::new(thread);
            if flags.custom_data_dir {
                // macOS 14. Before it, wry keeps such a folder's store its own way.
                let named = sel!(dataStoreForIdentifier:);
                let can: bool = msg_send![WKWebsiteDataStore::class(), respondsToSelector: named];
                if !can {
                    return;
                }
                // The window is given this configuration whole, and wry leaves
                // the store of one it is given alone.
                let id = NSUUID::from_bytes(folder_id(flags));
                config
                    .setWebsiteDataStore(&WKWebsiteDataStore::dataStoreForIdentifier(&id, thread));
            }
            let pool: Retained<AnyObject> = msg_send![&*config, processPool];
            let warm = sel!(_warmInitialProcess);
            let can: bool = msg_send![&*pool, respondsToSelector: warm];
            if can {
                let _: () = msg_send![&*pool, _warmInitialProcess];
            }
            BEGUN.set(Some(config));
        }
    }

    /// The configuration the window must be built with to get that process.
    pub fn take() -> Option<Retained<WKWebViewConfiguration>> {
        BEGUN.take()
    }
}
