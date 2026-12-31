//! The main window's way to the notes of a workspace hosted on this Mac.
//!
//! The console sends a workspace id and one engine command, and gets the answer
//! or a status number. It never gets a path, the server id or a credential, and
//! it cannot name another account's workspace or one that was never hosted.
//! Nothing here touches the network.
use super::TokenSource;
use context_engine::{
    device::Device,
    people::{Rules, Shared},
    Error,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Mutex;

/// The same bound as the local window's own requests.
const LARGEST: usize = 4 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    workspace_id: String,
    command: Value,
}

/// Not a status: this Mac answers for itself and holds no such workspace, which
/// lives on another of the owner's Macs. The page asks that one instead.
const NOT_HERE: u16 = 0;

/// Always answers: `{ok:true,value}` or `{ok:false,status}`. A save that failed
/// has to say why, or the page cannot tell a taken name from a stopped app.
pub fn local_notes(tokens: &dyn TokenSource, device: &Mutex<Device>, payload: Value) -> Value {
    said(answer(tokens, device, payload, |device, id, command| {
        device.execute_hosted(id, command)
    }))
}

/// The same workspaces for somebody the gateway let in, held to the settings it
/// sent, or the owner's word on who else a place is open to. Never the owner's
/// own door: without settings nothing here answers as the owner.
pub fn people_notes(tokens: &dyn TokenSource, device: &Mutex<Device>, payload: Value) -> Value {
    said(answer(tokens, device, payload, |device, id, asked| {
        let invalid = |_| Error::Invalid("Invalid command".into());
        match serde_json::from_value(asked).map_err(invalid)? {
            Asked::For { rules, command } => device.execute_for(id, &rules, command),
            Asked::Share { share } => device.share(id, &share).map(|()| json!({"shared":true})),
        }
    }))
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Asked {
    For { rules: Rules, command: Value },
    Share { share: Shared },
}

fn said(answer: Result<Value, u16>) -> Value {
    match answer {
        Ok(value) => json!({"ok":true,"value":value}),
        Err(NOT_HERE) => json!({"ok":false,"status":404,"error":"not_here"}),
        Err(status) => json!({"ok":false,"status":status}),
    }
}

fn answer(
    tokens: &dyn TokenSource,
    device: &Mutex<Device>,
    payload: Value,
    run: impl FnOnce(&mut Device, &str, Value) -> context_engine::Result<Value>,
) -> Result<Value, u16> {
    if payload.to_string().len() > LARGEST {
        return Err(413);
    }
    let request: Request = serde_json::from_value(payload).map_err(|_| 400u16)?;
    let mut device = device.lock().map_err(|_| 503u16)?;
    // Asked under the lock, so an account switch cannot land between the two.
    let owner = tokens.owner().ok_or(401u16)?;
    device
        .account(Some(owner.local_partition().ok_or(401u16)?))
        .map_err(|_| 403u16)?;
    let status = match run(&mut device, &request.workspace_id, request.command) {
        Ok(value) => return Ok(value),
        Err(error) => match error.code() {
            "conflict" => 409,
            "invalid" => 400,
            "forbidden" => 403,
            "not_found" => 404,
            _ => 503,
        },
    };
    if matches!(status, 403 | 503) && missing(&device, &request.workspace_id) {
        return Err(NOT_HERE);
    }
    Err(status)
}

/// Said only when everything kept here could be read: a workspace that is here
/// and damaged is not one that lives somewhere else. Neither is one whose move
/// here was asked for: the cloud may have switched before the copy is published.
fn missing(device: &Device, id: &str) -> bool {
    matches!(device.asked(id), Ok(None))
        && device.catalog().is_ok_and(|catalog| {
            catalog["unavailable"] == 0
                && catalog["spaces"]
                    .as_array()
                    .is_some_and(|spaces| spaces.iter().all(|space| space["id"] != id))
        })
}
