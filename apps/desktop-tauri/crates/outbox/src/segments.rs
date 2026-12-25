//! Transcript rows: which meeting one belongs to, and joining two lists of them.

use serde_json::{Map, Value};

const PREFIX: &str = "mtg_";
const ALPHABET: &str = "0123456789abcdefghjkmnpqrstvwxyz";
const LENGTH: usize = 20;

/// The meeting a row was minted for, or `None` when its id names none, which is not evidence of anything.
fn meeting_of(segment: &Value) -> Option<&str> {
    let head = segment.get("id")?.as_str()?.split('-').next()?;
    let rest = head.strip_prefix(PREFIX)?;
    (rest.len() == LENGTH && rest.chars().all(|c| ALPHABET.contains(c))).then_some(head)
}

/// Takes out rows minted for another meeting, and answers how many. Sending them would put one meeting's words in
/// another's note; the meeting that owns them has them already.
pub fn keep_own(session_id: &str, body: &mut Map<String, Value>) -> usize {
    let Some(Value::Array(rows)) = body.get_mut("segments") else {
        return 0;
    };
    let before = rows.len();
    rows.retain(|row| meeting_of(row).is_none_or(|named| named == session_id));
    before - rows.len()
}

/// Every row is content, so a later list adds to an earlier one. The same id replaces.
pub fn merge(existing: Vec<Value>, incoming: Vec<Value>) -> Vec<Value> {
    let mut rows: Vec<Value> = Vec::with_capacity(existing.len() + incoming.len());
    let mut places = std::collections::HashMap::new();
    for row in existing.into_iter().chain(incoming) {
        // A row with no id cannot be matched to another, so it is kept beside them.
        let id = row.get("id").and_then(Value::as_str).map(str::to_owned);
        match id.as_ref().and_then(|id| places.get(id)) {
            Some(&place) => rows[place] = row,
            None => {
                if let Some(id) = id {
                    places.insert(id, rows.len());
                }
                rows.push(row);
            }
        }
    }
    let start = |row: &Value| row.get("startMs").and_then(Value::as_f64).unwrap_or(0.0);
    let id = |row: &Value| row.get("id").and_then(Value::as_str).map(str::to_owned);
    rows.sort_by(|a, b| {
        start(a)
            .total_cmp(&start(b))
            .then_with(|| id(a).cmp(&id(b)))
    });
    rows
}
