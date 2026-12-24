//! One queued entry, sent as one request. The credential goes in a header and nowhere else, and no message made here
//! carries an address or anything that was sent.

use crate::entry::{Entry, Kind, Outcome, INVALID, UNAVAILABLE};
use reqwest::blocking::Client;
use reqwest::header::{HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use reqwest::redirect::Policy;
use serde_json::Value;
use std::io::Read;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(20);
const MAX_ANSWER: u64 = 1024 * 1024;
const MAX_MESSAGE: usize = 500;

pub const TIER_REFUSAL: &str = "This machine was approved for team-visible notes only. Filing a meeting would make it readable by everyone you share with, so it is holding them instead. Disconnect and connect it again, choosing to include private notes.";

/// What this computer holds after a person connected it. All three come from one record, so a token cannot be sent to a
/// gateway it was not minted for.
#[derive(Clone)]
pub struct Grant {
    /// No trailing slash.
    pub base_url: String,
    pub token: Option<String>,
    /// What the gateway said it granted, not what was asked for.
    pub scope: Option<String>,
}

/// Whether a meeting sent on this grant is filed privately. Anything short of that, or silent about it, would publish it
/// to everyone the folder is shared with.
pub fn covers_meetings(scope: Option<&str>) -> bool {
    let parts: Vec<_> = scope
        .unwrap_or_default()
        .split(|c: char| c.is_whitespace() || c == ',')
        .map(|part| {
            let bare = part.strip_prefix("context:");
            bare.or_else(|| part.strip_prefix("context."))
                .unwrap_or(part)
        })
        .collect();
    let has = |name| parts.contains(&name) || parts.contains(&"*") || parts.contains(&"all");
    has("write") && has("private")
}

/// A redirect is an answer from something that is not the gateway, and following one could take the meeting there.
pub fn http() -> reqwest::Result<Client> {
    Client::builder()
        .redirect(Policy::none())
        .timeout(TIMEOUT)
        .build()
}

fn encode(id: &str) -> String {
    if id == "." || id == ".." {
        return String::new();
    }
    let mut out = String::with_capacity(id.len());
    for byte in id.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// `None` when the entry names a workspace the gateway would not recognise. It would ignore the name and file the
/// meeting in this computer's own workspace, without a word.
fn route(entry: &Entry) -> Option<String> {
    let session = encode(&entry.session_id);
    let route = match entry.kind {
        Kind::Session => "/meetings/sessions".to_owned(),
        kind => format!("/meetings/sessions/{session}/{}", kind.name()),
    };
    match &entry.context {
        Value::Null => Some(route),
        Value::String(slug)
            if (2..=32).contains(&slug.len())
                && slug
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') =>
        {
            Some(format!("/@{slug}{route}"))
        }
        _ => None,
    }
}

pub fn post(http: &Client, grant: Option<&Grant>, entry: &Entry) -> Outcome {
    let Some(route) = route(entry) else {
        return Outcome::Refused {
            status: None,
            code: INVALID.into(),
            message: "this meeting is addressed to a context this machine cannot reach".into(),
            by_gateway: false,
        };
    };
    let credential = grant.and_then(|grant| {
        let token = grant.token.as_ref()?;
        let mut header = HeaderValue::from_str(&format!("Bearer {token}")).ok()?;
        header.set_sensitive(true);
        Some((grant, header))
    });
    let Some((grant, authorization)) = credential else {
        return Outcome::unavailable("this machine is not connected to a context yet");
    };
    // Held and not parked: nothing un-parks a meeting, and connecting again puts this right.
    if !covers_meetings(grant.scope.as_deref()) {
        return Outcome::unavailable(TIER_REFUSAL);
    }
    let Ok(body) = serde_json::to_vec(&entry.body) else {
        return Outcome::unavailable("this meeting could not be written out");
    };
    let sent = http
        .post(format!("{}{route}", grant.base_url))
        .header(AUTHORIZATION, authorization)
        .header(CONTENT_TYPE, "application/json")
        .body(body)
        .send();
    let response = match sent {
        Ok(response) => response,
        Err(e) if e.is_timeout() => return Outcome::unavailable("the request timed out"),
        Err(_) => return Outcome::unavailable("the network is unreachable"),
    };
    let status = response.status().as_u16();
    let mut bytes = Vec::new();
    let read = response.take(MAX_ANSWER).read_to_end(&mut bytes);
    let answer = match read {
        Ok(_) => serde_json::from_slice::<Value>(&bytes).ok(),
        Err(_) => None,
    };
    understand(status, answer.as_ref())
}

fn understand(status: u16, answer: Option<&Value>) -> Outcome {
    let text = |name: &str| {
        let text = answer?.get(name)?.as_str()?;
        (!text.is_empty()).then(|| text.to_owned())
    };
    if (200..300).contains(&status) {
        // A sign-in page answers 200 to everything. Taking that for the gateway would lose the meeting.
        return match answer {
            Some(Value::Object(_)) => Outcome::Sent {
                note_path: text("notePath"),
            },
            _ => Outcome::unavailable("the reply was not from a gateway"),
        };
    }
    let code = text("error");
    // A sign-in that ran out, or too many requests, is not an opinion about this meeting.
    let by_gateway = code.is_some() && status != 401 && status != 429;
    let message = match text("error_description").or_else(|| text("message")) {
        Some(said) => {
            let said: String = said.chars().filter(|c| !c.is_control()).collect();
            let short: String = said.chars().take(MAX_MESSAGE).collect();
            format!("{status}: {short}")
        }
        None => format!("gateway answered {status}"),
    };
    // With no code it was a proxy, whose 403 says nothing about this meeting: only the gateway can park one.
    let code = code.unwrap_or_else(|| UNAVAILABLE.into());
    Outcome::Refused {
        status: Some(status),
        code,
        message,
        by_gateway,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_meeting_is_only_sent_on_a_grant_that_files_it_privately() {
        for enough in [
            "context:write context:private",
            "write,private",
            "context.write context.private",
            "*",
            "context:*",
            "all",
        ] {
            assert!(covers_meetings(Some(enough)), "{enough}");
        }
        for short in [
            None,
            Some(""),
            Some("context:write"),
            Some("context:private context:read"),
            Some("context:write context:team"),
            Some("context:write not-private privateer"),
        ] {
            assert!(!covers_meetings(short), "{short:?}");
        }
    }
}
