//! Only called by the native recorder. Never forward a failed local slice to HTTP.
#[cfg(target_os = "macos")]
mod apple {
    use std::ffi::{c_char, CStr};
    extern "C" {
        fn context_draft_speech(id: *const c_char, action: *const c_char) -> *mut c_char;
        fn context_speech_ready() -> i32;
        fn context_speech_authorize() -> i32;
        fn context_speech_decode(bytes: *const u8, count: usize) -> *mut c_char;
    }
    pub fn dictate(id: &str, action: &str) -> Option<String> {
        let id = std::ffi::CString::new(id).ok()?;
        let action = std::ffi::CString::new(action).ok()?;
        // Swift returns one owned strdup allocation per command.
        unsafe {
            let ptr = context_draft_speech(id.as_ptr(), action.as_ptr());
            if ptr.is_null() {
                return None;
            }
            let reply = CStr::from_ptr(ptr).to_string_lossy().into_owned();
            libc::free(ptr.cast());
            Some(reply)
        }
    }
    pub fn available() -> bool {
        unsafe { context_speech_ready() == 1 }
    }
    pub fn authorize() -> bool {
        unsafe { context_speech_authorize() == 1 }
    }
    pub fn decode(data: &[u8]) -> Option<String> {
        // The synchronous Swift call copies the borrowed buffer and returns
        // either null (retry) or one strdup allocation, owned by this call.
        unsafe {
            let ptr = context_speech_decode(data.as_ptr(), data.len());
            if ptr.is_null() {
                return None;
            }
            let text = CStr::from_ptr(ptr).to_string_lossy().into_owned();
            libc::free(ptr.cast());
            Some(text)
        }
    }
}
#[cfg(target_os = "macos")]
pub use apple::*;
#[cfg(not(target_os = "macos"))]
pub fn available() -> bool {
    false
}
#[cfg(not(target_os = "macos"))]
pub fn authorize() -> bool {
    false
}
#[cfg(not(target_os = "macos"))]
pub fn decode(_: &[u8]) -> Option<String> {
    None
}

#[cfg(not(target_os = "macos"))]
pub fn dictate(_: &str, _: &str) -> Option<String> {
    None
}

pub fn streaming() -> bool {
    #[cfg(target_os = "macos")]
    unsafe {
        extern "C" {
            fn context_asr_ready() -> i32;
        }
        context_asr_ready() == 1
    }
    #[cfg(not(target_os = "macos"))]
    false
}

#[cfg(target_os = "macos")]
pub fn preview(data: &[u8]) -> Option<String> {
    use std::ffi::{c_char, CStr};
    extern "C" {
        fn context_speech_preview(bytes: *const u8, count: usize) -> *mut c_char;
    }
    // One borrowed WAV, one caller-owned copy, no retained pointer.
    unsafe {
        let ptr = context_speech_preview(data.as_ptr(), data.len());
        if ptr.is_null() {
            return None;
        }
        let text = CStr::from_ptr(ptr).to_string_lossy().into_owned();
        libc::free(ptr.cast());
        Some(text)
    }
}
#[cfg(not(target_os = "macos"))]
pub fn preview(_: &[u8]) -> Option<String> {
    None
}
