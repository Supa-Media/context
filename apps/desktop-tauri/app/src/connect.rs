//! Connecting this machine to a workspace. Ported from `main/connectFlow.ts`.
//!
//! The approval is put in front of the person in the way that asks the least:
//! the console already in the window approves it with the session it has; failing
//! that the approve screen opens in this window; failing that, in the browser.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use context_connection::{
    grant_covers_meetings, Connector, State, TokenSource, MEETING_TIER_REFUSAL,
};
use context_desktop_bridge::approval;
use context_desktop_bridge::services::ConnectionService;
use context_desktop_bridge::types::{
    ApprovalResult, ConnectionState, ConnectionView, PendingApproval,
};
use context_desktop_bridge::{origin, BridgeEvent};
use context_settings::Transcription;
use url::Url;

use crate::dialogs::{self, Words};
use crate::shell::Shell;
use crate::window;

/// Far past a round trip and far short of somebody giving up. For a page that
/// cannot answer: one that is offline, or in the middle of loading.
const ANSWER_PATIENCE: Duration = Duration::from_secs(4);

const TRANSCRIBE: Words = Words {
    title: "Transcribe meetings through your gateway?",
    detail: "Allow Context to record and send meeting audio to your gateway for transcription? On-device recordings stay on this Mac. Pending audio stays on this Mac until transcribed, then it is deleted.",
};

struct Handover {
    request_id: String,
    authorize: Url,
}

#[derive(Default)]
pub struct ConnectFlow {
    connecting: AtomicBool,
    error: Mutex<Option<String>>,
    handover: Mutex<Option<Handover>>,
}

impl ConnectFlow {
    /// The handover, once, and only for the request that is waiting.
    fn take(&self, request_id: &str) -> Option<Handover> {
        let mut held = self.handover.lock().unwrap();
        if held.as_ref().is_some_and(|h| h.request_id == request_id) {
            held.take()
        } else {
            None
        }
    }
}

pub struct Connection(pub Arc<Shell>);

#[async_trait]
impl ConnectionService for Connection {
    fn view(&self) -> ConnectionView {
        let shell = &self.0;
        let state = match shell.connection.state() {
            State::Connected => ConnectionState::Connected,
            State::Disconnected => ConnectionState::Disconnected,
            State::Revoked => ConnectionState::Revoked,
        };
        // Said before a meeting is recorded, not after it could not be filed.
        let too_narrow = shell
            .connection
            .scope()
            .is_some_and(|scope| !grant_covers_meetings(&scope))
            .then(|| MEETING_TIER_REFUSAL.to_owned());
        ConnectionView {
            state,
            gateway: shell.connection.base_url(),
            encrypted: shell.connection.encrypted(),
            connecting: shell.connect.connecting.load(Ordering::SeqCst),
            error: shell.connect.error.lock().unwrap().clone().or(too_narrow),
        }
    }

    fn connect(&self) {
        connect(&self.0);
    }

    fn disconnect(&self) {
        let shell = self.0.clone();
        tauri::async_runtime::spawn(async move {
            shell.page.invalidate_capture();
            shell.connection.disconnect().await;
            *shell.connect.error.lock().unwrap() = None;
            let _ = shell.settings.update(|s| s.gateway_base_url = None);
            shell.connection_moved();
        });
    }

    fn pending_approval(&self) -> Option<PendingApproval> {
        let held = self.0.connect.handover.lock().unwrap();
        held.as_ref().map(|h| PendingApproval {
            request_id: h.request_id.clone(),
        })
    }

    fn resolve_approval(&self, result: ApprovalResult) {
        let Some(handover) = self.0.connect.take(&result.request_id) else {
            return;
        };
        self.0.emit(BridgeEvent::PendingApproval(None));
        // Approved: the code is on its way to the address this machine listens on.
        if !result.approved {
            show_approve_screen(&self.0, &handover.authorize);
        }
    }
}

pub fn connect(shell: &Arc<Shell>) {
    if shell.connect.connecting.swap(true, Ordering::SeqCst) {
        return;
    }
    *shell.connect.error.lock().unwrap() = None;
    shell.connection_moved();
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        let outcome = run(&shell).await;
        end_approval(&shell);
        if let Err(why) = &outcome {
            *shell.connect.error.lock().unwrap() = Some(why.clone());
        }
        shell.connect.connecting.store(false, Ordering::SeqCst);
        shell.connection_moved();
        if outcome.is_ok() {
            ask_about_transcription(&shell).await;
        }
    });
}

async fn run(shell: &Arc<Shell>) -> Result<(), String> {
    let settings = shell.settings.get();
    let machine = settings
        .device_name
        .unwrap_or_else(|| gethostname::gethostname().to_string_lossy().into_owned());
    let connector = Connector::new();
    let pending = connector
        .begin(&settings.gateway_endpoint, &machine)
        .await
        .map_err(|why| why.to_string())?;

    if !ask_console(shell, &connector, &pending.authorize).await {
        show_approve_screen(shell, &pending.authorize);
    }
    let record = connector
        .finish(pending)
        .await
        .map_err(|why| why.to_string())?;
    let gateway = record.gateway_base_url.clone();
    shell.connection.connect(record).await?;
    // Approving this machine is the yes that turns recording on. Disconnecting
    // does not take it back: the meetings in the queue are still theirs.
    let _ = shell.settings.update(|s| {
        s.gateway_base_url = Some(gateway);
        s.capture_enabled = true;
    });
    Ok(())
}

/// Hand the parked request to the page in the window. `false` when there is no
/// page that could answer it, or no parked request.
async fn ask_console(shell: &Arc<Shell>, connector: &Connector, authorize: &Url) -> bool {
    if !shell.page.console_is_up() {
        return false;
    }
    let Some(target) = approval::target_for(authorize) else {
        return false;
    };
    let Some(request_id) = connector
        .redirect_of(authorize)
        .await
        .filter(|(status, _)| approval::is_parking_redirect(*status))
        .and_then(|(_, location)| approval::parked_request(&location, &shell.live))
    else {
        return false;
    };
    // Open before the page is told: approving walks the window to this address.
    shell
        .page
        .open_approval(target.authorize.clone(), target.callback);
    *shell.connect.handover.lock().unwrap() = Some(Handover {
        request_id: request_id.clone(),
        authorize: target.authorize,
    });
    shell.emit(BridgeEvent::PendingApproval(Some(PendingApproval {
        request_id: request_id.clone(),
    })));

    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(ANSWER_PATIENCE).await;
        if let Some(unanswered) = shell.connect.take(&request_id) {
            shell.emit(BridgeEvent::PendingApproval(None));
            show_approve_screen(&shell, &unanswered.authorize);
        }
    });
    true
}

fn show_approve_screen(shell: &Arc<Shell>, authorize: &Url) {
    match approval::target_for(authorize) {
        Some(target) => {
            shell
                .page
                .open_approval(target.authorize.clone(), target.callback);
            window::navigate(shell, target.authorize);
            window::show(shell);
        }
        None => window::open_in_browser(authorize),
    }
}

/// Close the two addresses, and bring the window back if it was sent away.
fn end_approval(shell: &Arc<Shell>) {
    if shell.connect.handover.lock().unwrap().take().is_some() {
        shell.emit(BridgeEvent::PendingApproval(None));
    }
    if !shell.page.close_approval() {
        return;
    }
    let away = shell.page.current().is_none_or(|url| {
        origin::pinned_origin(&url, &shell.live).is_none() || url.path() == "/authorize"
    });
    if away {
        window::navigate(shell, shell.live.clone());
    }
}

/// Asked once, by the person who has just connected, because nothing opens the
/// microphone until they say where the sound goes.
async fn ask_about_transcription(shell: &Arc<Shell>) {
    if shell.settings.get().transcription == Transcription::Cloud {
        return;
    }
    if dialogs::ask(shell, TRANSCRIBE, "Transcribe my meetings", "Not now").await {
        let _ = shell
            .settings
            .update(|s| s.transcription = Transcription::Cloud);
    }
}
