//! What the log may say about how a piece was heard.

use serde_json::Value;

/// The engine's own numbers about one piece: counts and readings, never a word.
pub(crate) fn evidence_line(id: &str, kept: usize, refused: u64, evidence: &Value) -> String {
    let head = format!("meeting_speech_evidence chunk={id} kept={kept} refused={refused}");
    let Some(evidence) = evidence.as_object() else {
        return format!("{head} evidence=absent");
    };
    [
        ("segments", "segments"),
        ("stated_no_speech", "statedNoSpeech"),
        ("stated_logprob", "statedLogprob"),
        ("kept_no_speech_max", "keptNoSpeechMax"),
        ("kept_logprob_min", "keptLogprobMin"),
        ("refused_no_speech_min", "refusedNoSpeechMin"),
        ("refused_logprob_max", "refusedLogprobMax"),
        ("duration", "duration"),
        ("duration_after_vad", "durationAfterVad"),
    ]
    .iter()
    .fold(head, |line, (name, key)| {
        match evidence.get(*key).and_then(Value::as_f64) {
            Some(value) => format!("{line} {name}={value}"),
            None => format!("{line} {name}=absent"),
        }
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn evidence_never_carries_a_word_and_never_invents_a_zero() {
        let line = evidence_line(
            "c-0",
            1,
            2,
            &json!({ "segments": 3, "text": "secret plan" }),
        );
        assert!(line.contains("segments=3") && line.contains("duration=absent"));
        assert!(!line.contains("secret"));
        assert!(evidence_line("c-0", 0, 0, &Value::Null).ends_with("evidence=absent"));
    }
}
