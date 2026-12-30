//! Questions and messages in the system's own dialogs.
//!
//! On the window when there is one: a dialog that belongs to nothing stops the
//! whole app on a Mac, and with it the queue that may be sending a meeting.

use std::sync::Arc;

use rfd::{AsyncFileDialog, AsyncMessageDialog, MessageButtons, MessageDialogResult, MessageLevel};
use tokio::sync::oneshot;

use crate::shell::Shell;
use crate::window;

#[derive(Debug, Clone, Copy)]
pub struct Words {
    pub title: &'static str,
    pub detail: &'static str,
}

/// `true` when the person pressed `yes`.
pub async fn ask(shell: &Arc<Shell>, words: Words, yes: &'static str, no: &'static str) -> bool {
    let answer = on_main(shell, move |shell| {
        parented(shell, words)
            .set_buttons(MessageButtons::OkCancelCustom(yes.into(), no.into()))
            .show()
    })
    .await;
    match answer {
        Some(MessageDialogResult::Ok) => true,
        Some(MessageDialogResult::Custom(pressed)) => pressed == yes,
        _ => false,
    }
}

pub fn tell(shell: &Arc<Shell>, words: Words) {
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        on_main(&shell, move |shell| {
            parented(shell, words)
                .set_buttons(MessageButtons::Ok)
                .show()
        })
        .await;
    });
}

/// `None` is Cancel.
pub async fn pick_folders(shell: &Arc<Shell>) -> Option<Vec<String>> {
    let chosen = on_main(shell, |shell| {
        let mut dialog = AsyncFileDialog::new().set_title("Folders Tex may use");
        if let Some(window) = window::get(shell) {
            dialog = dialog.set_parent(&window);
        }
        dialog.pick_folders()
    })
    .await??;
    Some(
        chosen
            .iter()
            .filter_map(|folder| folder.path().to_str().map(str::to_owned))
            .collect(),
    )
}

fn parented(shell: &Shell, words: Words) -> AsyncMessageDialog {
    let dialog = AsyncMessageDialog::new()
        .set_level(MessageLevel::Info)
        .set_title(words.title)
        .set_description(words.detail);
    match window::get(shell).filter(|w| w.is_visible().unwrap_or(false)) {
        Some(window) => dialog.set_parent(&window),
        None => dialog,
    }
}

/// Dialogs open on the main thread and are waited for off it.
pub(crate) async fn on_main<F>(
    shell: &Arc<Shell>,
    open: impl FnOnce(&Shell) -> F + Send + 'static,
) -> Option<F::Output>
where
    F: std::future::Future + Send + 'static,
    F::Output: Send + 'static,
{
    let (send, answer) = oneshot::channel();
    let held = shell.clone();
    shell
        .app
        .run_on_main_thread(move || {
            let dialog = open(&held);
            tauri::async_runtime::spawn(async move {
                let _ = send.send(dialog.await);
            });
        })
        .ok()?;
    answer.await.ok()
}
