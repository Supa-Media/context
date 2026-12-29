//! What Rust answers is what the page reads.
//!
//! The preload rebuilds every payload from the fields it knows, so one Rust
//! starts sending is lost without a word until the preload is taught it. That
//! happened to `audioWaiting`, and the page would have filed a meeting without
//! the words still waiting. Each payload here is written out whole, so a new
//! field does not compile until this test sends it.

use std::io::Write;
use std::process::{Command, Stdio};

use context_desktop_bridge::channels as ch;
use context_desktop_bridge::events::BridgeEvent;
use context_desktop_bridge::types::*;
use serde_json::{json, Value};

/// The built preload in a page of its own, over a shell that answers from a list.
const SCRIPT: &str = r#"
import { readFileSync } from "node:fs";
import vm from "node:vm";
let text = ""; for await (const part of process.stdin) text += part;
const { asked, pushed } = JSON.parse(text);
const seen = {};
let push;
const page = { location: { origin: "https://console.test", pathname: "/console" }, setTimeout };
page.window = page.top = page;
page.__TAURI_INTERNALS__ = {
  invoke: async (command, args) => {
    if (args.channel === "context:console-capture-start" && (!args.payload.localSpeech || !args.payload.receipts)) {
      throw Error("local capture flags were dropped");
    }
    return command === "bridge" ? { ok: true, value: asked[args.channel] ?? null } : null;
  },
  transformCallback: (handler) => ((push = handler), 1),
};
const facts = {
  origins: [page.location.origin], failurePath: "/none", offlineStore: false,
  shell: { app: "Context", version: "1.0.0", platform: "linux" },
};
vm.createContext(page);
vm.runInContext(`(()=>{const __CONTEXT_SHELL__=${JSON.stringify(facts)};\n${readFileSync(process.argv[1], "utf8")}})();`, page);
const d = page.desktop;
const meeting = "mtg_0123456789abcdefghjk";
const asks = {
  "context:capabilities": () => d.capabilities(),
  "context:console-capture-start": () => d.startCapture({ sessionId: meeting, mic: true, systemAudio: true, localSpeech: true, receipts: true }),
  "context:console-capture-stop": () => d.stopCapture(),
  "context:connection-get": () => d.connection.get(),
  "context:connection-pending-approval": () => d.connection.pendingApproval(),
  "context:outbox-status": () => d.outbox.status(),
  "context:meetings-write": () => d.meetings.write({ sessionId: meeting, kind: "finalize", context: null, body: {} }),
  "context:imessage-status": () => d.imessage.status(),
  "context:imessage-download": () => d.imessage.download(),
  "context:agent-status": () => d.agent.status(),
  "context:agent-ask": () => d.agent.ask({ question: "?" }),
  "context:machine-status": () => d.machine.status(),
};
for (const channel of Object.keys(asked)) seen[channel] = await asks[channel]();
const hears = {
  "context:on-segment": (h) => d.onSegment(h),
  "context:on-level": (h) => d.onLevel(h),
  "context:on-capture-state": (h) => d.onCaptureState(h),
  "context:on-connection": (h) => d.connection.onChange(h),
  "context:on-pending-approval": (h) => d.connection.onPendingApproval((pending) => h({ pending })),
  "context:on-outbox": (h) => d.outbox.onChange(h),
  "context:on-imessage": (h) => d.imessage.onChange(h),
  "context:on-machine": (h) => d.machine.onChange(h),
  "context:on-detection": (h) => d.onDetection(h),
  "context:on-tray-command": (h) => d.onTrayCommand(h),
};
for (const [index, channel] of Object.keys(pushed).entries()) {
  hears[channel]((value) => (seen[channel] = value));
  push({ index, message: { channel, payload: pushed[channel] } });
}
process.stdout.write(JSON.stringify(seen));
"#;

/// JSON has one kind of number.
fn plain(value: Value) -> Value {
    match value {
        Value::Object(map) => map.into_iter().map(|(k, v)| (k, plain(v))).collect(),
        Value::Array(items) => items.into_iter().map(plain).collect(),
        Value::Number(number) => json!(number.as_f64().unwrap()),
        other => other,
    }
}

fn some(text: &str) -> Option<String> {
    Some(text.to_owned())
}

#[test]
fn every_field_reaches_the_page() {
    let connection = ConnectionView {
        state: ConnectionState::Connected,
        gateway: some("https://mcp.example.test"),
        encrypted: true,
        connecting: true,
        error: some("Try again."),
    };
    let approval = PendingApproval {
        request_id: "request".into(),
    };
    let outbox = OutboxStatus {
        pending: 2,
        parked: 1,
        last_error: some("Offline."),
    };
    let imessage = ImessageStatus {
        enabled: true,
        permission: FullDiskAccess::Granted,
        last_synced_at: Some(5),
        last_error: some("Stopped."),
        backup: Some(MessagesBackupView {
            phase: MessagesBackupPhase::Copying,
            copied_rows: 3,
            total_rows: 9,
            reached_back: Some(4),
            problem: some("offline"),
            account: some("+1 ••• 0142"),
            machine: some("A Mac"),
            files: Some(MessagesBackupFiles {
                pictures: true,
                videos: true,
                bytes: 7,
            }),
        }),
        live: Some(MessagesLiveView {
            phase: MessagesLivePhase::Online,
            account: some("+1 ••• 0142"),
            machine: some("A Mac"),
        }),
        sending: Some(ImessageSending {
            enabled: true,
            automation: FullDiskAccess::Granted,
        }),
    };
    let machine = MachineRunStatus {
        available: true,
        enabled: true,
        state: MachineRunState::Online,
        slots: 4,
        busy: 2,
        awake: true,
        message: some("Working."),
    };
    let asked = json!({
        ch::CAPABILITIES: Capabilities {
            local_speech: false,
            system_audio: true,
            mic: true,
            detection: true,
            tray: true,
            outbox: true,
            connection: true,
        },
        ch::START_CAPTURE: CaptureStarted {
            session_id: "mtg_0123456789abcdefghjk".into(),
            mic: true,
            system_audio: true,
            started_at_ms: 11,
            transcribes_at: TranscribesAt::Cloud,
            notice: some("Only your microphone."),
        },
        ch::STOP_CAPTURE: CaptureSummary {
            session_id: "mtg_0123456789abcdefghjk".into(),
            ended_at_ms: 12,
            duration_ms: 13,
            segments: 14,
            frames: 15,
            pending: 16,
            audio_waiting: 17,
        },
        ch::CONNECTION_GET: connection,
        ch::CONNECTION_PENDING_APPROVAL: approval,
        ch::OUTBOX_STATUS: outbox,
        ch::MEETINGS_WRITE: MeetingWriteAck {
            session_id: "mtg_0123456789abcdefghjk".into(),
            queued: true,
            note_path: some("meetings/standup.md"),
            rejected: Some(Rejection {
                code: "meeting_invalid".into(),
                message: "Not taken.".into(),
            }),
            audio_waiting: 18,
        },
        ch::IMESSAGE_STATUS: imessage,
        ch::IMESSAGE_DOWNLOAD: MessagesBackupDownload::Done {
            conversations: 1,
            transcripts: 2,
            pictures: 3,
            not_copied: 4,
        },
        ch::AGENT_STATUS: LocalAgentStatus {
            available: true,
            name: some("Claude Code"),
        },
        ch::AGENT_ASK: LocalAgentReply::Answer {
            answer: "Yes.".into(),
            provider: "claude".into(),
            steps: vec![LocalAgentStep { tool: "search".into(), ok: true }],
        },
        ch::MACHINE_STATUS: machine,
    });
    let pushed: serde_json::Map<String, Value> = [
        BridgeEvent::Segment(TranscriptSegment {
            id: "segment".into(),
            start_ms: 1,
            end_ms: 2,
            text: "Hello".into(),
            speaker: some("Ada"),
            channel: SegmentChannel::System,
            confidence: Some(0.5),
        }),
        BridgeEvent::Level(AudioLevel {
            mic: 0.25,
            system_audio: 0.5,
        }),
        BridgeEvent::CaptureState(CaptureStateUpdate {
            state: CaptureState::Recording,
            capturing: true,
            fault: Some(CaptureFault {
                recoverable: true,
                message: "The microphone went away.".into(),
            }),
            notice: some("Only your microphone."),
        }),
        BridgeEvent::Connection(connection),
        BridgeEvent::PendingApproval(Some(approval)),
        BridgeEvent::Outbox(outbox),
        BridgeEvent::Imessage(imessage),
        BridgeEvent::Machine(machine),
        BridgeEvent::Detection(Some(DetectionView {
            active: true,
            episode: some("episode"),
            suggested_title: some("Standup"),
            source_label: "Zoom".into(),
            summary: "A call".into(),
            evidence: vec!["Zoom Meeting".into()],
            degraded_notice: some("Titles are hidden."),
            attendees: 3,
        })),
        BridgeEvent::TrayCommand(TrayCommand::Pause),
    ]
    .iter()
    .map(|event| {
        let (channel, payload) = event.wire();
        (channel.to_owned(), payload)
    })
    .collect();
    assert_eq!(pushed.len(), ch::PUSHED.len(), "a push is missing here");

    let preload = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../app/src/preload.generated.js"
    );
    let mut node = Command::new("node")
        .args(["--input-type=module", "-e", SCRIPT, preload])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("this repository's tests need node");
    let input = json!({ "asked": asked, "pushed": pushed }).to_string();
    node.stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    let output = node.wait_with_output().unwrap();
    assert!(output.status.success());
    let seen = plain(serde_json::from_slice(&output.stdout).unwrap());

    for (channel, sent) in asked.as_object().unwrap().iter().chain(&pushed) {
        assert_eq!(seen[channel], plain(sent.clone()), "{channel}");
    }
}
