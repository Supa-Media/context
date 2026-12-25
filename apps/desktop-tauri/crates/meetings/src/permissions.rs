//! Asking for the microphone, at the moment it is wanted and not before.
//!
//! Read fresh at every start. System audio is not here on purpose: macOS asks
//! about it when the tap opens, and a refusal costs that half, not the meeting.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PermissionStatus {
    Granted,
    Denied,
    Restricted,
    NotDetermined,
}

pub trait Permissions: Send + Sync {
    fn microphone(&self) -> PermissionStatus;
    /// Show the system's dialog and wait. Never call this on the main thread.
    fn request_microphone(&self) -> PermissionStatus;
}

pub fn ensure_microphone(permissions: &dyn Permissions) -> bool {
    let status = match permissions.microphone() {
        PermissionStatus::NotDetermined => permissions.request_microphone(),
        known => known,
    };
    status == PermissionStatus::Granted
}

/// Where System Settings keeps each switch.
pub const MICROPHONE_SETTINGS_URL: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";
pub const SYSTEM_AUDIO_SETTINGS_URL: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";

pub struct SystemPermissions;

#[cfg(windows)]
impl Permissions for SystemPermissions {
    fn microphone(&self) -> PermissionStatus {
        if crate::audio::windows::microphone_allowed() {
            PermissionStatus::Granted
        } else {
            PermissionStatus::Denied
        }
    }

    /// Windows asks nobody on a desktop app's behalf.
    fn request_microphone(&self) -> PermissionStatus {
        self.microphone()
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
impl Permissions for SystemPermissions {
    // A desktop Linux app has no microphone switch to read: opening the device
    // is the answer.
    fn microphone(&self) -> PermissionStatus {
        PermissionStatus::Granted
    }

    fn request_microphone(&self) -> PermissionStatus {
        PermissionStatus::Granted
    }
}

#[cfg(target_os = "macos")]
impl Permissions for SystemPermissions {
    fn microphone(&self) -> PermissionStatus {
        use objc2_av_foundation::{AVAuthorizationStatus, AVCaptureDevice, AVMediaTypeAudio};
        // SAFETY: a constant media type and a class method with no other needs.
        let status = unsafe {
            let Some(audio) = AVMediaTypeAudio else {
                return PermissionStatus::Restricted;
            };
            AVCaptureDevice::authorizationStatusForMediaType(audio)
        };
        match status {
            AVAuthorizationStatus::Authorized => PermissionStatus::Granted,
            AVAuthorizationStatus::Denied => PermissionStatus::Denied,
            AVAuthorizationStatus::NotDetermined => PermissionStatus::NotDetermined,
            _ => PermissionStatus::Restricted,
        }
    }

    fn request_microphone(&self) -> PermissionStatus {
        use block2::RcBlock;
        use objc2::runtime::Bool;
        use objc2_av_foundation::{AVCaptureDevice, AVMediaTypeAudio};
        let (answer, answered) = std::sync::mpsc::channel();
        let handler = RcBlock::new(move |granted: Bool| {
            let _ = answer.send(granted.as_bool());
        });
        // SAFETY: the block is copied by AVFoundation and sends once.
        unsafe {
            let Some(audio) = AVMediaTypeAudio else {
                return PermissionStatus::Restricted;
            };
            AVCaptureDevice::requestAccessForMediaType_completionHandler(audio, &handler);
        }
        match answered.recv() {
            Ok(true) => PermissionStatus::Granted,
            _ => PermissionStatus::Denied,
        }
    }
}
