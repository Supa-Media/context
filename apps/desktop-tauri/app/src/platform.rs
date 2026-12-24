//! The few answers only the window system has.

use std::sync::Arc;

use async_trait::async_trait;
use context_desktop_bridge::calendar::Upcoming;
use context_desktop_bridge::services::PlatformService;
use context_desktop_bridge::types::SpellingCheck;

use crate::shell::Shell;
use crate::{calendar, dialogs};

const FULL_DISK_ACCESS: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";

#[cfg(target_os = "macos")]
const SPELLING_PATIENCE: std::time::Duration = std::time::Duration::from_secs(3);

pub struct Platform(pub Arc<Shell>);

#[async_trait]
impl PlatformService for Platform {
    #[cfg(target_os = "macos")]
    async fn check_spelling(&self, word: &str) -> SpellingCheck {
        let (send, answer) = tokio::sync::oneshot::channel();
        let word = word.to_owned();
        let asked = self.0.app.run_on_main_thread(move || {
            let _ = send.send(spelling::check(&word));
        });
        if asked.is_err() {
            return SpellingCheck::default();
        }
        // The first word starts the system's spelling service, which takes a
        // moment. A longer wait than this is a menu with no suggestions.
        match tokio::time::timeout(SPELLING_PATIENCE, answer).await {
            Ok(Ok(check)) => check,
            _ => SpellingCheck::default(),
        }
    }

    /// WebKitGTK underlines words itself and has no list to give.
    #[cfg(not(target_os = "macos"))]
    async fn check_spelling(&self, _word: &str) -> SpellingCheck {
        SpellingCheck::default()
    }

    async fn pick_folders(&self) -> Option<Vec<String>> {
        dialogs::pick_folders(&self.0).await
    }

    fn open_full_disk_access_settings(&self) {
        if cfg!(target_os = "macos") {
            let _ = open::that_detached(FULL_DISK_ACCESS);
        }
    }

    fn set_upcoming(&self, upcoming: Upcoming) {
        calendar::set_upcoming(&self.0, upcoming);
    }
}

#[cfg(target_os = "macos")]
mod spelling {
    use context_desktop_bridge::types::SpellingCheck;
    use objc2_app_kit::NSSpellChecker;
    use objc2_foundation::{NSRange, NSString};

    /// On the main thread, which is where the checker lives.
    pub fn check(word: &str) -> SpellingCheck {
        let checker = NSSpellChecker::sharedSpellChecker();
        let text = NSString::from_str(word);
        let wrong = checker.checkSpellingOfString_startingAt(&text, 0);
        if wrong.length == 0 {
            return SpellingCheck::default();
        }
        let guesses = checker.guessesForWordRange_inString_language_inSpellDocumentWithTag(
            NSRange::new(0, text.length()),
            &text,
            None,
            0,
        );
        SpellingCheck {
            misspelled: true,
            suggestions: guesses
                .map(|found| found.iter().map(|word| word.to_string()).collect())
                .unwrap_or_default(),
        }
    }
}
