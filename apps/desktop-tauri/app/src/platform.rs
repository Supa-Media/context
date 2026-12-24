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

pub struct Platform(pub Arc<Shell>);

#[async_trait]
impl PlatformService for Platform {
    #[cfg(target_os = "macos")]
    async fn check_spelling(&self, word: &str) -> SpellingCheck {
        spelling::check(&self.0.app, word).await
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

/// Starts the Mac's spelling service, so the first word asked about is not the
/// one that waits for it. For after the console is up.
#[cfg(target_os = "macos")]
pub async fn warm_spelling(app: &tauri::AppHandle) {
    spelling::ready(app).await;
}

#[cfg(target_os = "macos")]
mod spelling {
    use std::ptr::NonNull;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;
    use std::time::Duration;

    use block2::RcBlock;
    use context_desktop_bridge::types::SpellingCheck;
    use objc2_app_kit::NSSpellChecker;
    use objc2_foundation::{
        NSArray, NSInteger, NSOrthography, NSRange, NSString, NSTextCheckingResult,
        NSTextCheckingType,
    };
    use tauri::AppHandle;
    use tokio::sync::oneshot;
    use tokio::time::{sleep, timeout};

    /// How long a word waits for the service. Longer is a menu nobody waits for.
    const PATIENCE: Duration = Duration::from_secs(5);
    const ASK_AGAIN: Duration = Duration::from_millis(250);
    /// Wrong in every language, so a service that finds no fault with it is one
    /// that is not running yet.
    const KNOWN_WRONG: &str = "recieve";

    static RUNNING: AtomicBool = AtomicBool::new(false);

    /// "No mistake" is also what a service that has not started says, so a word
    /// is asked about only once the service has found a mistake.
    pub async fn check(app: &AppHandle, word: &str) -> SpellingCheck {
        if !ready(app).await {
            return SpellingCheck::default();
        }
        let (send, answer) = oneshot::channel();
        let word = word.to_owned();
        let _ = app.run_on_main_thread(move || {
            let _ = send.send(ask(&word));
        });
        match timeout(PATIENCE, answer).await {
            Ok(Ok(check)) => check,
            _ => SpellingCheck::default(),
        }
    }

    pub async fn ready(app: &AppHandle) -> bool {
        let answered = timeout(PATIENCE, async {
            while !RUNNING.load(Ordering::Relaxed) && !finds_the_mistake(app).await {
                sleep(ASK_AGAIN).await;
            }
            RUNNING.store(true, Ordering::Relaxed);
        });
        answered.await.is_ok()
    }

    /// Asked without holding the main thread, because starting the service can
    /// take seconds.
    async fn finds_the_mistake(app: &AppHandle) -> bool {
        let (send, answer) = oneshot::channel();
        let send = Mutex::new(Some(send));
        let _ = app.run_on_main_thread(move || {
            let text = NSString::from_str(KNOWN_WRONG);
            let done = RcBlock::new(
                move |_: NSInteger,
                      found: NonNull<NSArray<NSTextCheckingResult>>,
                      _: NonNull<NSOrthography>,
                      _: NSInteger| {
                    // SAFETY: the array is alive for as long as this call.
                    let found = unsafe { found.as_ref() }.count() > 0;
                    if let Some(send) = send.lock().ok().and_then(|mut held| held.take()) {
                        let _ = send.send(found);
                    }
                },
            );
            // SAFETY: no options, and the handler touches only what is `Send`,
            // so it may be called on any queue.
            unsafe {
                NSSpellChecker::sharedSpellChecker()
                    .requestCheckingOfString_range_types_options_inSpellDocumentWithTag_completionHandler(
                        &text,
                        NSRange::new(0, text.length()),
                        NSTextCheckingType::Spelling.0,
                        None,
                        0,
                        Some(&done),
                    );
            }
        });
        answer.await.unwrap_or(false)
    }

    /// On the main thread, which is where the checker lives.
    fn ask(word: &str) -> SpellingCheck {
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
