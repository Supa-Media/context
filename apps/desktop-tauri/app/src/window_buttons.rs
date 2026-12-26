//! Putting the red, yellow and green buttons where Electron puts them.
//!
//! The page leaves a bar for them, and `TRAFFIC_LIGHTS.y` is the gap above
//! them that centres them in it. tao, asked for a `y`, only makes the title bar
//! that much taller than a button, and leaves each button at the height AppKit
//! gave it from that bar's bottom edge. So the gap comes out short by exactly
//! that height, 9 points on macOS 26, and the buttons sat above the page's own.
//! It is asked of AppKit rather than written down, because it has changed
//! between versions of macOS.

use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send};
use objc2_foundation::{NSPoint, NSRect, NSSize};

/// `NSWindowStyleMask`: titled, closable, miniaturizable, resizable, and content under the title bar.
const STYLE: usize = 1 | 1 << 1 | 1 << 2 | 1 << 3 | 1 << 15;
const BUFFERED: usize = 2;
const CLOSE_BUTTON: usize = 0;

/// The `y` to ask tao for, so that the buttons' tops end up `gap` below the window's.
pub fn y_for(gap: f64) -> f64 {
    gap + height_in_bar().unwrap_or(0.0)
}

/// How far above its title bar's bottom edge AppKit puts a button, read from a window nobody sees.
fn height_in_bar() -> Option<f64> {
    objc2::MainThreadMarker::new()?;
    let place = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(400.0, 300.0));
    // SAFETY: on the main thread. A window made in code would release itself a
    // second time when closed, so it is told not to; it is never shown.
    unsafe {
        let window: Option<Retained<AnyObject>> = msg_send![
            msg_send![class!(NSWindow), alloc],
            initWithContentRect: place,
            styleMask: STYLE,
            backing: BUFFERED,
            defer: true
        ];
        let window = window?;
        let _: () = msg_send![&*window, setReleasedWhenClosed: false];
        let close: Option<Retained<AnyObject>> =
            msg_send![&*window, standardWindowButton: CLOSE_BUTTON];
        let frame: NSRect = msg_send![&*close?, frame];
        Some(frame.origin.y).filter(|y| (0.0..40.0).contains(y))
    }
}
