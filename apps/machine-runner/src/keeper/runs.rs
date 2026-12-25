//! The runs that may use a saved login, as the keeper saw Context assign them, and their open forwarders.
//!
//! The worker names a run and nothing else. Where its requests go, for which websites, until when and with which
//! grant is all from the assignment that came in on the keeper's own socket. A run gets one forwarder, once: it closes
//! when the run's result passes, when Context stops the run, at the run's time limit, when the worker says it is done
//! or when the worker is gone, and never opens again.

use crate::conn::Dial;
use crate::forwarder::{self, Forwarder, Opened, Sign, Spec};
use crate::machine::now_ms;
use crate::protocol::{Assign, Logins, RunnerMsg, ServerMsg};
use crate::state::State;
use anyhow::Result;
use ed25519_dalek::Signer;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;

/// How long a run that is over is remembered past its time limit.
const REMEMBERED_MS: u64 = 24 * 60 * 60 * 1000;

/// What the worker is told of an open forwarder: `Opened`, on the wire between the two.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Said {
    port: u16,
    password: String,
    ca_pem: String,
}

/// Without the password: `Local` is printed in errors.
impl std::fmt::Debug for Said {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a forwarder on port {}", self.port)
    }
}

impl From<Said> for Opened {
    fn from(s: Said) -> Opened {
        Opened {
            port: s.port,
            password: s.password,
            ca_pem: s.ca_pem,
        }
    }
}

enum Is {
    /// Assigned, and not asked for yet.
    Assigned {
        logins: Logins,
        token: String,
        /// The environment's network rule (`RunEnvironment::only`).
        only: Option<Vec<String>>,
    },
    Open(#[allow(dead_code)] Forwarder),
    Over,
}

struct Run {
    is: Is,
    ends_at_ms: u64,
}

pub struct Runs {
    machine_id: String,
    grant: String,
    endpoint: String,
    /// This computer is a server for bots (`service install --system --server`).
    server: bool,
    sign: Sign,
    runs: HashMap<String, Run>,
}

impl Runs {
    pub fn new(state: &State, dial: &Dial, endpoint: &str, server: bool) -> Result<Runs> {
        let key = state.signing_key()?;
        Ok(Runs {
            machine_id: dial.machine_id.clone(),
            grant: dial.grant.clone(),
            endpoint: endpoint.to_string(),
            server,
            sign: Arc::new(move |text| key.sign(text).to_bytes()),
            runs: HashMap::new(),
        })
    }

    /// A frame of Context's, before it is passed on.
    pub fn context_said(&mut self, said: &ServerMsg) {
        match said {
            ServerMsg::Assign(a) => self.assigned(a),
            ServerMsg::Cancel(c) => self.over(&c.run_id),
            ServerMsg::Goodbye(_) => self.runs.clear(),
            _ => {}
        }
    }

    /// A frame of the worker's.
    pub fn worker_said(&mut self, said: &RunnerMsg) {
        match said {
            RunnerMsg::Result(r) => self.over(&r.run_id),
            // Not started, so Context may offer it again: only what was never opened is forgotten.
            RunnerMsg::Refuse(r) => {
                if let Some(Is::Assigned { .. }) = self.runs.get(&r.run_id).map(|r| &r.is) {
                    self.runs.remove(&r.run_id);
                }
            }
            _ => {}
        }
    }

    fn assigned(&mut self, a: &Assign) {
        let now = now_ms();
        self.runs
            .retain(|_, r| r.ends_at_ms.saturating_add(REMEMBERED_MS) > now);
        // Context's newest word on a run is the one that counts: an earlier assignment nothing was opened for is gone,
        // also where this one has no logins or is not its owner's.
        if let Some(Is::Assigned { .. }) = self.runs.get(&a.run_id).map(|r| &r.is) {
            self.runs.remove(&a.run_id);
        }
        let Some(logins) = &a.logins else { return };
        // The worker refuses these too (`logins::refused`). It is not the one to be trusted with it.
        if !a.from_owner || crate::confine::needed(a) {
            return;
        }
        // A run on a server always has its environment's network rule. None is a mistake, not every website.
        if self.server && a.environment.is_none() {
            return;
        }
        // One forwarder a run, ever.
        if self.runs.contains_key(&a.run_id) {
            return;
        }
        let run = Run {
            is: Is::Assigned {
                logins: logins.clone(),
                token: a.grant.token.clone(),
                only: a.environment.as_ref().and_then(|e| e.only()),
            },
            ends_at_ms: a.deadline,
        };
        self.runs.insert(a.run_id.clone(), run);
    }

    fn spec(
        &self,
        run_id: &str,
        (logins, token, only): (Logins, String, Option<Vec<String>>),
        ends_at_ms: u64,
    ) -> Spec {
        Spec {
            machine_id: self.machine_id.clone(),
            machine_grant: self.grant.clone(),
            endpoint: self.endpoint.clone(),
            run_id: run_id.to_string(),
            run_token: token,
            url: logins.url,
            hosts: logins.hosts,
            only,
            ends_at_ms,
            server: self.server,
            sign: self.sign.clone(),
        }
    }

    /// Opens this run's forwarder, the first time it is asked for. None is a refusal.
    pub async fn open(&mut self, run_id: &str) -> Option<Said> {
        let run = self.runs.get_mut(run_id)?;
        if !matches!(run.is, Is::Assigned { .. }) {
            return None;
        }
        let Is::Assigned {
            logins,
            token,
            only,
        } = std::mem::replace(&mut run.is, Is::Over)
        else {
            return None;
        };
        let ends_at_ms = run.ends_at_ms;
        let spec = self.spec(run_id, (logins, token, only), ends_at_ms);
        let run = self.runs.get_mut(run_id)?;
        match forwarder::open(spec).await {
            Ok(open) => {
                let Opened {
                    port,
                    password,
                    ca_pem,
                } = open.opened().clone();
                run.is = Is::Open(open);
                Some(Said {
                    port,
                    password,
                    ca_pem,
                })
            }
            Err(e) => {
                eprintln!("run {run_id}: no forwarder: {e}");
                None
            }
        }
    }

    /// Closes the run's forwarder at once, and for good.
    pub fn over(&mut self, run_id: &str) {
        if let Some(run) = self.runs.get_mut(run_id) {
            run.is = Is::Over;
        }
    }
}

#[cfg(test)]
pub mod tests;
