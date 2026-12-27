//! The picture in AppKit: a snapshot of the web view, and an image laid over it.

use std::path::Path;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send, AnyThread, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSAppearanceCustomization, NSAppearanceNameAqua, NSAppearanceNameDarkAqua,
    NSAutoresizingMaskOptions, NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSImageScaling,
    NSImageView, NSUserInterfaceItemIdentification, NSView,
};
use objc2_foundation::{
    ns_string, NSArray, NSData, NSDictionary, NSError, NSNumber, NSString,
    NSURLIsExcludedFromBackupKey, NSURL,
};
use tauri::WebviewWindow;

use super::Picture;

/// Of 1: a page of text stays sharp and the file stays under a megabyte.
const QUALITY: f64 = 0.8;

fn dark(view: &NSView) -> bool {
    // SAFETY: two constants AppKit always has.
    let (aqua, dark) = unsafe { (NSAppearanceNameAqua, NSAppearanceNameDarkAqua) };
    view.effectiveAppearance()
        .bestMatchFromAppearancesWithNames(&NSArray::from_slice(&[aqua, dark]))
        .is_some_and(|name| &*name == dark)
}

/// `false` when it is not of this window: another size, or the other theme.
pub fn cover(window: &WebviewWindow, picture: Picture) -> bool {
    let (tell, told) = std::sync::mpsc::channel();
    let asked = window.with_webview(move |webview| {
        // SAFETY: the window's live WKWebView, which is an NSView.
        let page: &NSView = unsafe { &*webview.inner().cast() };
        let _ = tell.send(lay(page, &picture).is_some());
    });
    // On the main thread, where windows are made, that has already run.
    asked.is_ok() && told.recv().unwrap_or(false)
}

fn lay(page: &NSView, picture: &Picture) -> Option<()> {
    let thread = MainThreadMarker::new()?;
    let bounds = page.bounds();
    let fits = (bounds.size.width - picture.width).abs() < 1.0
        && (bounds.size.height - picture.height).abs() < 1.0;
    if !fits || dark(page) != picture.dark {
        return None;
    }
    let image = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(&picture.jpeg))?;
    let view = NSImageView::initWithFrame(NSImageView::alloc(thread), bounds);
    view.setImage(Some(&image));
    view.setImageScaling(NSImageScaling::ScaleAxesIndependently);
    view.setAutoresizingMask(
        NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
    );
    view.setIdentifier(Some(ns_string!("last-look")));
    page.addSubview(&view);
    Some(())
}

pub fn uncover(window: &WebviewWindow) {
    let _ = window.with_webview(|webview| {
        // SAFETY: as in `cover`.
        let page: &NSView = unsafe { &*webview.inner().cast() };
        for view in page.subviews() {
            if view.identifier().as_deref() == Some(ns_string!("last-look")) {
                view.removeFromSuperview();
            }
        }
    });
}

pub fn leave_out_of_backups(file: &Path) -> bool {
    let url = NSURL::fileURLWithPath(&NSString::from_str(&file.to_string_lossy()));
    let yes = NSNumber::new_bool(true);
    // SAFETY: the key takes a boolean number, which this is.
    unsafe { url.setResourceValue_forKey_error(Some(&yes), NSURLIsExcludedFromBackupKey) }.is_ok()
}

pub async fn take(window: &WebviewWindow) -> Option<Picture> {
    let (tell, told) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |webview| {
            // SAFETY: as in `cover`.
            let page: &NSView = unsafe { &*webview.inner().cast() };
            let (size, dark) = (page.bounds().size, dark(page));
            let tell = std::cell::Cell::new(Some(tell));
            let done = RcBlock::new(move |image: *mut NSImage, _why: *mut NSError| {
                // SAFETY: null, or an image that lives as long as this call.
                let pixels = unsafe { image.as_ref() }
                    .and_then(NSImage::TIFFRepresentation)
                    .map(|data| data.to_vec());
                if let Some(tell) = tell.take() {
                    let _ = tell.send(pixels.map(|pixels| (pixels, size, dark)));
                }
            });
            // SAFETY: WKWebView's own selector, on the main thread.
            unsafe {
                let page: &AnyObject = &*webview.inner().cast();
                let none: Option<&AnyObject> = None;
                let _: () =
                    msg_send![page, takeSnapshotWithConfiguration: none, completionHandler: &*done];
            }
        })
        .ok()?;
    let (pixels, size, dark) = told.await.ok()??;
    // Packing it takes tens of milliseconds, so not on the main thread.
    let jpeg = tokio::task::spawn_blocking(move || pack(&pixels))
        .await
        .ok()??;
    Some(Picture {
        width: size.width,
        height: size.height,
        dark,
        jpeg,
    })
}

fn pack(pixels: &[u8]) -> Option<Vec<u8>> {
    let image = NSBitmapImageRep::imageRepWithData(&NSData::with_bytes(pixels))?;
    let quality = NSNumber::new_f64(QUALITY);
    // SAFETY: a bitmap, the JPEG type, and the one property it takes, a number.
    let data: Option<Retained<NSData>> = unsafe {
        let options: Retained<NSDictionary<AnyObject, AnyObject>> = msg_send![
            class!(NSDictionary),
            dictionaryWithObject: &*quality,
            forKey: objc2_app_kit::NSImageCompressionFactor
        ];
        msg_send![&*image, representationUsingType: NSBitmapImageFileType::JPEG, properties: &*options]
    };
    data.map(|data| data.to_vec())
}
