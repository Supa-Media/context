use super::{About, Courier, Owner};

impl Courier {
    /// A recording begins, and is this person's. May wait for the keychain.
    pub fn open(&self, session: &str, page: bool, owner: Option<Owner>) {
        self.open_with_engine(session, page, owner, false);
    }
    pub(crate) fn open_with_engine(
        &self,
        session: &str,
        page: bool,
        owner: Option<Owner>,
        local: bool,
    ) -> bool {
        let standalone = context_desktop_bridge::types::is_recording_id(session);
        let spool = &self.shared.spool;
        if standalone && spool.require_key().is_err() {
            return false;
        }
        spool.ready();
        let _ending = self.shared.endings.lock().unwrap();
        if !matches!(spool.available(session), Ok(true)) {
            return false;
        }
        let mut state = self.shared.state.lock().unwrap();
        let meeting = state.meetings.entry(session.to_owned()).or_default();
        if meeting.open || !meeting.sent.is_empty() {
            return false;
        }
        meeting.open = true;
        meeting.about.page = page;
        meeting.about.local = local;
        meeting.about.owner = owner;
        meeting.closed = None;
        meeting.not_yet_since = None;
        meeting.refused_since = None;
        // This app's own meetings are filed in the person's own workspace.
        meeting.about.addressed |= !page;
        true
    }

    /// Whose meeting it is, as far as is known here. `None` for a meeting this
    /// computer holds nothing of, `Some(None)` for one nobody can be named for.
    pub fn owner_of(&self, session: &str) -> Option<Option<Owner>> {
        let state = self.shared.state.lock().unwrap();
        let held = state.meetings.get(session).map(|m| m.about.owner.clone());
        drop(state);
        held.or_else(|| Some(self.shared.spool.about(session)?.owner))
    }

    /// Which workspace the page files a meeting in.
    pub fn address(&self, session: &str, context: Option<&str>) {
        let spool = &self.shared.spool;
        let changed = |about: &mut About| {
            let new = !about.addressed || about.context.as_deref() != context;
            about.addressed = true;
            about.context = context.map(str::to_owned);
            new
        };
        // The page can queue its session before microphone permission returns.
        // Remember that address even if open_with_engine has not run yet.
        self.shared
            .meeting(session, |meeting| changed(&mut meeting.about));
        let _ending = self.shared.endings.lock().unwrap();
        if let Some(mut about) = spool.about(session) {
            if changed(&mut about) {
                if let Err(error) = spool.describe(session, &about) {
                    log::error!("meeting_audio_not_addressed session={session} {error}");
                }
            }
        }
    }
}
