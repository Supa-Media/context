//! Only called by the native recorder. Never forward a failed local slice to HTTP.
#[cfg(target_os = "macos")]
mod apple {
    use std::ffi::{c_char,CStr};
    extern "C" {
        fn context_speech_ready() -> i32;
        fn context_speech_authorize() -> i32;
        fn context_speech_decode(bytes: *const u8, count: usize) -> *mut c_char;
    }
    pub fn available() -> bool { unsafe { context_speech_ready() == 1 } }
    pub fn authorize() -> bool { unsafe { context_speech_authorize() == 1 } }
    pub fn decode(data: &[u8]) -> Option<String> {
        // The synchronous Swift call copies the borrowed buffer and returns
        // either null (retry) or one strdup allocation, owned by this call.
        unsafe {
            let ptr = context_speech_decode(data.as_ptr(), data.len());
            if ptr.is_null() { return None; }
            let text = CStr::from_ptr(ptr).to_string_lossy().into_owned();
            libc::free(ptr.cast());
            Some(text)
        }
    }
}
#[cfg(target_os = "macos")]
pub use apple::*;
#[cfg(not(target_os = "macos"))]
pub fn available() -> bool { false }
#[cfg(not(target_os = "macos"))]
pub fn authorize() -> bool { false }
#[cfg(not(target_os = "macos"))]
pub fn decode(_: &[u8]) -> Option<String> { None }
