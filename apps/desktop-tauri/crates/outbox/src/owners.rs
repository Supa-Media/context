//! Whose each meeting is, kept after the meeting itself has gone.

use context_connection::Owner;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Theirs {
    /// `None` for meetings nobody can be named for.
    owner: Option<Owner>,
    meetings: Vec<String>,
}

/// Every meeting this queue has heard of. Nothing is ever taken out: the page can write to a meeting long after its last
/// write went, and one that is not here would be taken for the person's who is connected by then. A meeting costs its id.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub(crate) struct Owners(Vec<Theirs>);

impl Owners {
    /// `None` for a meeting that is not here, `Some(None)` for one nobody can be named for.
    pub fn of(&self, session_id: &str) -> Option<Option<&Owner>> {
        let known = |theirs: &&Theirs| theirs.meetings.iter().any(|id| id == session_id);
        self.0.iter().find(known).map(|t| t.owner.as_ref())
    }

    /// The first answer stays.
    pub fn keep(&mut self, session_id: &str, owner: Option<&Owner>) {
        if self.of(session_id).is_some() {
            return;
        }
        let id = session_id.to_owned();
        match self.0.iter_mut().find(|t| t.owner.as_ref() == owner) {
            Some(theirs) => theirs.meetings.push(id),
            None => self.0.push(Theirs {
                owner: owner.cloned(),
                meetings: vec![id],
            }),
        }
    }

    pub fn learn(&mut self, who: &Owner) -> bool {
        let mut learned = false;
        for theirs in &mut self.0 {
            if let Some(owner) = theirs.owner.as_ref().and_then(|o| o.learned(who)) {
                theirs.owner = Some(owner);
                learned = true;
            }
        }
        learned
    }

    pub fn adopt(&mut self, other: Self) {
        for theirs in other.0 {
            for id in &theirs.meetings {
                self.keep(id, theirs.owner.as_ref());
            }
        }
    }
}
