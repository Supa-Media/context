//! The channel names, equal to `BRIDGE_CHANNELS` in `contract.ts`.

macro_rules! channels {
    ($list:ident: $($name:ident = $value:literal,)*) => {
        $(pub const $name: &str = $value;)*
        pub const $list: &[&str] = &[$($name),*];
    };
}

// Asked by the page. `Host::handle` answers every one of these and nothing else.
channels! { ASKED:
    CAPABILITIES = "context:capabilities",
    START_CAPTURE = "context:console-capture-start",
    PAUSE_CAPTURE = "context:console-capture-pause",
    RESUME_CAPTURE = "context:console-capture-resume",
    STOP_CAPTURE = "context:console-capture-stop",
    CONNECTION_GET = "context:connection-get",
    CONNECTION_CONNECT = "context:connection-connect",
    CONNECTION_DISCONNECT = "context:connection-disconnect",
    CONNECTION_PENDING_APPROVAL = "context:connection-pending-approval",
    CONNECTION_RESOLVE_APPROVAL = "context:connection-resolve-approval",
    OUTBOX_STATUS = "context:outbox-status",
    OUTBOX_DRAIN = "context:outbox-drain",
    MEETINGS_WRITE = "context:meetings-write",
    IMESSAGE_STATUS = "context:imessage-status",
    IMESSAGE_SET_ENABLED = "context:imessage-set-enabled",
    IMESSAGE_REQUEST_FULL_DISK_ACCESS = "context:imessage-request-full-disk-access",
    IMESSAGE_SET_FILES = "context:imessage-set-files",
    IMESSAGE_DOWNLOAD = "context:imessage-download",
    IMESSAGE_FORGET = "context:imessage-forget",
    IMESSAGE_SET_SENDING = "context:imessage-set-sending",
    AGENT_STATUS = "context:agent-status",
    AGENT_ASK = "context:agent-ask",
    CALENDAR_SET_UPCOMING = "context:calendar-set-upcoming",
    MACHINE_STATUS = "context:machine-status",
    MACHINE_SET_ENABLED = "context:machine-set-enabled",
    MACHINE_ID = "context:machine-id",
    MACHINE_PICK_FOLDERS = "context:machine-pick-folders",
}

// Pushed to the page.
channels! { PUSHED:
    SEGMENT = "context:on-segment",
    LEVEL = "context:on-level",
    CAPTURE_STATE = "context:on-capture-state",
    CONNECTION_CHANGE = "context:on-connection",
    PENDING_APPROVAL_CHANGE = "context:on-pending-approval",
    OUTBOX_CHANGE = "context:on-outbox",
    IMESSAGE_CHANGE = "context:on-imessage",
    MACHINE_CHANGE = "context:on-machine",
    DETECTION = "context:on-detection",
    TRAY_COMMAND = "context:on-tray-command",
}

// In the contract, but answered by the preload from values the shell put in it:
// a page in this shell has no synchronous channel to ask on.
channels! { IN_PRELOAD:
    ORIGIN = "context:console-origin",
    SHELL = "context:console-shell",
}

/// Asked of the shell, and not in `BRIDGE_CHANNELS`: Electron answers spelling
/// inside the preload, where its checker lives. Here the checker is the
/// system's, so the word has to cross.
pub const SPELLING_CHECK: &str = "context:spelling-check";

/// Also in no contract: every method of `offlineStore` is a call on this one.
pub const OFFLINE_STORE: &str = "context:offline-store";

/// Optional Tauri-only acknowledgment of standalone local speech.
pub const DICTATE: &str = "context:dictate";
pub const RECORDING_QUEUE: &str = "context:recording-queue";
