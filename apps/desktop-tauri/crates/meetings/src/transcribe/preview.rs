// Only overwrite an open piece. A late decode after pause, close or rotation
// must never resurrect a draft or become a transcript receipt.
use super::{AudioFrame, Channel, Courier, Instant};
use std::time::Duration;

#[derive(Default)]
pub(super) struct Draft {
    pub text: String,
    last: Option<Instant>,
    busy: bool,
}

impl Draft {
    fn begin(&mut self) -> bool {
        if self.busy
            || self
                .last
                .is_some_and(|t| t.elapsed() < Duration::from_millis(550))
        {
            return false;
        }
        self.last = Some(Instant::now());
        self.busy = true;
        true
    }
}

impl Courier {
    pub(super) fn preview(&self, session: &str, frame: &AudioFrame) {
        if frame.duration_ms < 500 || !context_recordings::local::streaming() {
            return;
        }
        let channel = frame.channel;
        let index = {
            let mut state = self.shared.state.lock().unwrap();
            let Some(m) = state.meetings.get_mut(session) else {
                return;
            };
            if !m.open
                || !m.about.local
                || !m.about.page
                || m.closed.is_some()
                || !m.drafts.entry(channel).or_default().begin()
            {
                return;
            }
            m.sent.get(&channel).copied().unwrap_or_default()
        };
        let shared = self.shared.clone();
        let id = session.to_owned();
        let data = frame.data.clone();
        let _ = std::thread::Builder::new()
            .name("live-speech".into())
            .spawn(move || {
                let text = context_recordings::local::preview(&data);
                let mut state = shared.state.lock().unwrap();
                let Some(m) = state.meetings.get_mut(&id) else {
                    return;
                };
                if m.open
                    && m.closed.is_none()
                    && m.sent.get(&channel).copied().unwrap_or_default() == index
                {
                    if let Some(draft) = m.drafts.get_mut(&channel) {
                        draft.busy = false;
                        if let Some(text) = text {
                            draft.text = text;
                        }
                    }
                }
            });
    }

    pub(crate) fn read_preview(&self, session: &str) -> Result<serde_json::Value, String> {
        let state = self.shared.state.lock().unwrap();
        let m = state
            .meetings
            .get(session)
            .filter(|m| m.open && m.closed.is_none() && m.about.page && m.about.local)
            .ok_or_else(|| "Recording unavailable.".to_owned())?;
        let text = |channel| m.drafts.get(&channel).map_or("", |d| d.text.as_str());
        Ok(serde_json::json!({"mic": text(Channel::Mic), "system": text(Channel::System)}))
    }
}

#[test]
fn live_preview_is_bounded_even_when_decode_is_slow() {
    let mut draft = Draft::default();
    assert!(draft.begin());
    assert!(!draft.begin());
    draft.busy = false;
    assert!(!draft.begin());
}
