//! One page call in, one envelope out.
//!
//! The caller has already checked who is asking ([`crate::origin::is_bridge_sender`]).
//! This half reads what was asked: every payload is rebuilt from the fields the
//! contract declares, so a page cannot add one, and a value that chooses an
//! address (a meeting id, a write's kind) is checked against a closed set.

use serde_json::{json, Map, Value};

use crate::calendar;
use crate::channels as ch;
use crate::services::{Answer, Services};
use crate::types::*;

const NO_SESSION: &str = "This meeting has no id, so there is nothing to file its recording under.";
const UNWRITABLE: &str =
    "This machine could not take that meeting, so it is being kept where it is.";
/// As in the Electron preload: a run of letters longer than this is not a word.
const SPELLING_WORD_MAX: usize = 64;
const SPELLING_SUGGESTIONS_MAX: usize = 5;
const MAX_MACHINE_FOLDERS: usize = 20;

#[derive(Clone)]
pub struct Host {
    services: Services,
}

impl Host {
    pub fn new(services: Services) -> Self {
        Self { services }
    }

    pub fn services(&self) -> &Services {
        &self.services
    }

    /// `{ok: true, value}` or `{ok: false, message}`. `Err` is a channel this
    /// shell does not answer, which is refused rather than explained.
    pub async fn handle(&self, channel: &str, payload: Value) -> Result<Value, UnknownChannel> {
        Ok(match self.answer(channel, payload).await? {
            Ok(value) => json!({ "ok": true, "value": value }),
            Err(message) => json!({ "ok": false, "message": message }),
        })
    }

    async fn answer(&self, channel: &str, payload: Value) -> Result<Answer<Value>, UnknownChannel> {
        let s = &self.services;
        let none = |answer: Answer<()>| answer.map(|()| Value::Null);
        Ok(match channel {
            ch::CAPABILITIES => Ok(json!(self.capabilities())),
            ch::START_CAPTURE => match start_request(&payload) {
                Some(request) => s.capture.start(request).await.map(|v| json!(v)),
                None => Err(NO_SESSION.into()),
            },
            ch::PAUSE_CAPTURE => none(s.capture.pause().await),
            ch::RESUME_CAPTURE => none(s.capture.resume().await),
            ch::STOP_CAPTURE => s.capture.stop().await.map(|v| json!(v)),

            ch::CONNECTION_GET => Ok(json!(s.connection.view())),
            ch::CONNECTION_CONNECT => {
                s.connection.connect();
                Ok(Value::Null)
            }
            ch::CONNECTION_DISCONNECT => {
                s.connection.disconnect();
                Ok(Value::Null)
            }
            ch::CONNECTION_PENDING_APPROVAL => Ok(json!(s.connection.pending_approval())),
            ch::CONNECTION_RESOLVE_APPROVAL => {
                if let Some(result) = approval_result(&payload) {
                    s.connection.resolve_approval(result);
                }
                Ok(Value::Null)
            }

            ch::OUTBOX_STATUS => Ok(json!(s.meetings.outbox())),
            ch::OUTBOX_DRAIN => {
                s.meetings.drain();
                Ok(Value::Null)
            }
            ch::MEETINGS_WRITE => match meeting_write(&payload) {
                Some(write) => s.meetings.write(write).await.map(|v| json!(v)),
                None => Err(UNWRITABLE.into()),
            },

            ch::IMESSAGE_STATUS => Ok(json!(s.imessage.status())),
            ch::IMESSAGE_SET_ENABLED => none(s.imessage.set_enabled(enabled(&payload)).await),
            ch::IMESSAGE_SET_FILES => none(
                s.imessage
                    .set_files(MessagesBackupFilesChoice {
                        pictures: payload["pictures"].as_bool(),
                        videos: payload["videos"].as_bool(),
                    })
                    .await,
            ),
            ch::IMESSAGE_DOWNLOAD => s.imessage.download().await.map(|v| json!(v)),
            ch::IMESSAGE_FORGET => none(s.imessage.forget().await),
            ch::IMESSAGE_SET_SENDING => none(s.imessage.set_sending(enabled(&payload)).await),
            ch::IMESSAGE_REQUEST_FULL_DISK_ACCESS => {
                s.platform.open_full_disk_access_settings();
                Ok(Value::Null)
            }

            ch::AGENT_STATUS => Ok(json!(s.local_agent.status().await)),
            ch::AGENT_ASK => Ok(json!(s.local_agent.ask(agent_ask(&payload)).await)),

            ch::CALENDAR_SET_UPCOMING => {
                s.platform.set_upcoming(calendar::upcoming_from(&payload));
                Ok(Value::Null)
            }

            ch::MACHINE_STATUS => Ok(json!(s.machine.status())),
            ch::MACHINE_SET_ENABLED => s
                .machine
                .set_enabled(enabled(&payload))
                .await
                .map(|v| json!(v)),
            ch::MACHINE_ID => Ok(json!(s.machine.id().await.filter(|id| is_machine_id(id)))),
            ch::MACHINE_PICK_FOLDERS => Ok(json!(s.platform.pick_folders().await.map(folders))),

            ch::DICTATE => {
                let id = payload["id"].as_str().unwrap_or("");
                let action = payload["action"].as_str().unwrap_or("");
                if is_recording_id(id) && matches!(action, "open" | "read" | "stop" | "cancel") {
                    s.capture
                        .dictate(id.into(), action.into())
                        .await
                        .map(Value::String)
                } else {
                    Err(NO_SESSION.into())
                }
            }
            ch::RECORDING_QUEUE => {
                let id = payload["id"].as_str().unwrap_or("");
                let action = payload["action"].as_str().unwrap_or("");
                let chunk = payload["chunk"].as_str().unwrap_or("");
                if (is_recording_id(id)
                    && matches!(action, "next" | "confirm" | "discard" | "preview")
                    || is_meeting_id(id) && action == "confirm")
                    && chunk.len() <= 96
                {
                    s.capture
                        .recording_queue(id.into(), action.into(), chunk.into())
                        .await
                } else {
                    Err(NO_SESSION.into())
                }
            }
            ch::SPELLING_CHECK => Ok(json!(self.spelling(&payload).await)),
            ch::OFFLINE_STORE => match &s.offline {
                Some(offline) => offline.call(payload).await,
                None => return Err(UnknownChannel),
            },
            _ => return Err(UnknownChannel),
        })
    }

    /// What this machine can do. The menu bar is the shell's, the grant is asked
    /// after each time, and the rest is the recorder's to claim.
    pub fn capabilities(&self) -> Capabilities {
        let recorder = self.services.capture.capabilities();
        Capabilities {
            local_speech: recorder.local_speech,
            system_audio: recorder.system_audio,
            mic: recorder.mic,
            detection: recorder.detection,
            tray: true,
            outbox: recorder.outbox,
            connection: self.services.connection.view().state == ConnectionState::Connected,
        }
    }

    async fn spelling(&self, payload: &Value) -> SpellingCheck {
        let word = payload["word"].as_str().unwrap_or("");
        if word.is_empty()
            || word.chars().count() > SPELLING_WORD_MAX
            || word.chars().any(char::is_whitespace)
        {
            return SpellingCheck::default();
        }
        let mut check = self.services.platform.check_spelling(word).await;
        check.suggestions.truncate(SPELLING_SUGGESTIONS_MAX);
        check
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct UnknownChannel;

/// Only `true` is true.
fn enabled(payload: &Value) -> bool {
    payload["enabled"] == Value::Bool(true)
}

fn is_true(value: &Value) -> bool {
    *value == Value::Bool(true)
}

fn session_id(payload: &Value) -> Option<String> {
    let id = payload["sessionId"].as_str()?.trim();
    is_meeting_id(id).then(|| id.to_owned())
}

fn start_request(payload: &Value) -> Option<StartCaptureRequest> {
    let local_speech = is_true(&payload["localSpeech"]);
    let id = payload["sessionId"].as_str()?.trim();
    if !(is_meeting_id(id) || local_speech && is_recording_id(id)) {
        return None;
    }
    Some(StartCaptureRequest {
        local_speech,
        receipts: local_speech && is_meeting_id(id) && is_true(&payload["receipts"]),
        session_id: id.to_owned(),
        mic: is_true(&payload["mic"]),
        system_audio: is_true(&payload["systemAudio"]),
    })
}

fn meeting_write(payload: &Value) -> Option<MeetingWrite> {
    let body: Map<String, Value> = payload["body"].as_object()?.clone();
    Some(MeetingWrite {
        session_id: session_id(payload)?,
        kind: serde_json::from_value(payload["kind"].clone()).ok()?,
        context: payload["context"].as_str().map(str::to_owned),
        body,
    })
}

fn approval_result(payload: &Value) -> Option<ApprovalResult> {
    let request_id = payload["requestId"].as_str()?;
    if request_id.is_empty() || request_id.len() > 256 {
        return None;
    }
    Some(ApprovalResult {
        request_id: request_id.to_owned(),
        approved: is_true(&payload["approved"]),
    })
}

fn agent_ask(payload: &Value) -> LocalAgentAsk {
    let place = &payload["place"];
    let note = &place["note"];
    LocalAgentAsk {
        question: payload["question"].as_str().unwrap_or("").to_owned(),
        context: place["context"].as_str().map(str::to_owned),
        note: note["path"].as_str().map(|path| LocalAgentNote {
            path: path.to_owned(),
            visibility: note["visibility"].as_str().unwrap_or("private").to_owned(),
            readable: note["readable"] != Value::Bool(false),
            unsaved: is_true(&note["unsaved"]),
        }),
        meeting_live: is_true(&place["meetingLive"]),
    }
}

fn is_machine_id(value: &str) -> bool {
    (1..=64).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn folders(chosen: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for path in chosen {
        if path.starts_with('/') && path.len() <= 1024 && !out.contains(&path) {
            out.push(path);
        }
        if out.len() == MAX_MACHINE_FOLDERS {
            break;
        }
    }
    out
}

#[cfg(test)]
mod recording_requests {
    use super::*;

    #[test]
    fn standalone_ids_are_only_valid_for_local_capture() {
        let id = "rec_11111111111111111111111111111111";
        let request = json!({"sessionId": id, "mic": true, "localSpeech": true});
        assert!(start_request(&request).unwrap().local_speech);
        assert!(session_id(&request).is_none());
        assert!(start_request(&json!({"sessionId": id, "mic": true})).is_none());
        assert!(start_request(&json!({"sessionId": "rec_bad", "localSpeech": true})).is_none());
    }
}
