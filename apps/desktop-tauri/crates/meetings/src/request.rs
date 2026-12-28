//! One piece of audio as one request.

use std::time::Duration;

use base64::prelude::{Engine, BASE64_STANDARD};
use context_connection::Credential;
use serde_json::{json, Value};

use crate::gateway::{Gateway, Http};
use crate::protocol::{chunk_id, transcribe_route};
use crate::refusal::{refusal_of, Refusal};
use crate::spool::Piece;

const TIMEOUT: Duration = Duration::from_secs(45);
const MIME_TYPE: &str = "audio/wav";

pub fn id_of(piece: &Piece) -> String {
    chunk_id(&piece.session, piece.channel, piece.index)
}

/// `credential` is the one the piece was checked against. It is not asked for
/// again here, because the answer may be somebody else by then.
pub fn transcribe(
    http: &dyn Http,
    gateway: &dyn Gateway,
    credential: &Credential,
    piece: &Piece,
    data: &[u8],
    context: Option<&str>,
) -> Result<Value, Refusal> {
    let body = json!({
        "audioBase64": BASE64_STANDARD.encode(data),
        "mimeType": MIME_TYPE,
        "chunkId": id_of(piece),
        "offsetMs": piece.at_ms,
        "durationMs": piece.duration_ms,
    });
    let route = transcribe_route(&piece.session, context);
    let url = format!("{}{route}", credential.base_url);
    let reply = http
        .post_json(
            &url,
            &credential.token,
            body.to_string().as_bytes(),
            TIMEOUT,
        )
        .map_err(|_| Refusal::Later)?;
    if reply.status == 401 {
        gateway.refused(&credential.token);
    }
    let answer = serde_json::from_slice::<Value>(&reply.body);
    if (200..300).contains(&reply.status) {
        // A sign-in page answers 200 to everything, and has heard nothing.
        return answer
            .ok()
            .filter(|answer| answer["segments"].is_array())
            .ok_or(Refusal::Later);
    }
    let answer = answer.unwrap_or_default();
    Err(refusal_of(
        reply.status,
        answer["error"].as_str().unwrap_or(""),
    ))
}
