use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use std::sync::{Arc, Mutex as StdMutex, MutexGuard};
use std::time::Duration;
use tokio::sync::Mutex;
use tokio::time::Instant;

use crate::request::{is_address, now_ms, Refused, Request};
use crate::script::{Messages, ScriptError, Service};
use crate::state::{Automation, Ending, Store};

/// Who an address is, from this Mac's own Contacts and conversations.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Person {
    /// Absent when no contact, or more than one, has the address.
    pub name: Option<String>,
    /// The service of the newest one-to-one text with them.
    pub service: Option<String>,
}

/// The row Messages wrote for a text it was given.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SentRow {
    pub sent: bool,
    pub delivered: bool,
    pub failed: bool,
}

/// What this crate reads on the Mac, all of it read-only and none of it kept.
pub trait Texts: Send + Sync + 'static {
    /// Whether the app has Full Disk Access.
    fn readable(&self) -> bool;
    fn newest_row(&self) -> Option<i64>;
    /// The person's own row after `after_row`, to this address, with exactly these words.
    fn sent(&self, after_row: i64, address: &str, text: &str) -> Option<SentRow>;
    fn person(&self, address: &str) -> Person;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Answer {
    /// Their device has it.
    Delivered,
    /// Apple or the phone network has it. An SMS never says more.
    Sent,
    /// It may have gone. Never sent again; the person looks in Messages.
    Unconfirmed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Checked {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub service: Service,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct State {
    pub enabled: bool,
    pub automation: Automation,
}

/// How long to wait for the row, and how often to look.
#[derive(Clone, Copy, Debug)]
pub struct Timing {
    pub look: Duration,
    /// For any row, or for one that is still going.
    pub sent: Duration,
    /// After it is sent, for the other device to say it has it.
    pub delivered: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            look: Duration::from_millis(500),
            sent: Duration::from_secs(20),
            delivered: Duration::from_secs(5),
        }
    }
}

/// Sending from this Mac. One of these per app, holding the app's data folder.
pub struct MessagesSend<T, M>(Arc<Inner<T, M>>);

struct Inner<T, M> {
    texts: T,
    messages: M,
    timing: Timing,
    store: StdMutex<Store>,
    /// One text at a time, so that a row is never matched to the wrong request.
    turn: Mutex<()>,
}

impl<T: Texts, M: Messages> MessagesSend<T, M> {
    pub fn new(folder: &Path, texts: T, messages: M, timing: Timing) -> Self {
        Self(Arc::new(Inner {
            texts,
            messages,
            timing,
            store: StdMutex::new(Store::open(folder)),
            turn: Mutex::new(()),
        }))
    }

    pub fn state(&self) -> State {
        self.0.state()
    }

    /// The person's switch. Turning it on asks macOS for control of Messages, and stays off if that is refused.
    pub async fn set_enabled(&self, enabled: bool) -> Result<State, Refused> {
        let inner = &self.0;
        let found = if enabled {
            inner.messages.probe().await
        } else {
            Ok(())
        };
        let automation = match found {
            _ if !enabled => inner.state().automation,
            Ok(()) | Err(ScriptError::NoAccount) => Automation::Granted,
            Err(ScriptError::NotAllowed) => Automation::Denied,
            Err(ScriptError::Unknown) => Automation::Unknown,
        };
        inner
            .store()
            .set(enabled && found.is_ok(), automation)
            .map_err(|_| Refused::Unavailable)?;
        match found {
            Ok(()) => Ok(inner.state()),
            Err(error) => Err(error.into()),
        }
    }

    /// [`crate::CHECK_OP`]: `{ to }`.
    pub async fn check(&self, args: Value) -> Result<Checked, Refused> {
        let to = args.get("to").and_then(Value::as_str).unwrap_or_default();
        if !is_address(to) {
            return Err(Refused::Invalid);
        }
        let (inner, to) = (self.0.clone(), to.to_owned());
        inner.allowed().await?;
        blocking(move || {
            inner.ready()?;
            let person = inner.texts.person(&to);
            Ok(Checked {
                service: service_for(&to, &person),
                name: person.name,
            })
        })
        .await
    }

    /// [`crate::SEND_OP`]: a [`Request`]. Runs to its end even if the caller goes away, so its ending is always kept.
    pub async fn send(&self, args: Value) -> Result<Answer, Refused> {
        let request: Request = serde_json::from_value(args).map_err(|_| Refused::Invalid)?;
        let inner = self.0.clone();
        tokio::spawn(async move { inner.send(request).await })
            .await
            .unwrap_or(Ok(Answer::Unconfirmed))
    }
}

impl<T: Texts, M: Messages> Inner<T, M> {
    fn store(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap_or_else(|held| held.into_inner())
    }

    fn state(&self) -> State {
        let store = self.store();
        State {
            enabled: store.enabled(),
            automation: store.automation(),
        }
    }

    fn ready(&self) -> Result<(), Refused> {
        let store = self.store();
        if !store.enabled() {
            return Err(Refused::Off);
        }
        if store.full(now_ms()) {
            return Err(Refused::Limit);
        }
        drop(store);
        if !self.texts.readable() {
            return Err(Refused::NeedsFullDiskAccess);
        }
        Ok(())
    }

    /// Asks macOS again after it said no, since the person may have allowed it in System Settings.
    async fn allowed(&self) -> Result<(), Refused> {
        let state = self.state();
        if !state.enabled || state.automation != Automation::Denied {
            return Ok(());
        }
        let found = self.messages.probe().await;
        if matches!(found, Ok(()) | Err(ScriptError::NoAccount)) {
            let _ = self.store().found(Automation::Granted);
        }
        found.map_err(Refused::from)
    }

    async fn send(self: Arc<Self>, request: Request) -> Result<Answer, Refused> {
        let _turn = self.turn.lock().await;
        if let Some(ending) = self.store().ending(&request.id) {
            return match ending {
                Ending::Delivered => Ok(Answer::Delivered),
                Ending::Sent => Ok(Answer::Sent),
                Ending::Asked => Ok(Answer::Unconfirmed),
                Ending::NotDelivered => Err(Refused::NotDelivered),
                Ending::NotAsked => Err(Refused::Expired),
            };
        }
        // After the wait for a turn, so one that waited too long is refused here.
        request.check(now_ms())?;
        let (inner, to) = (self.clone(), request.to.clone());
        let (service, before) = blocking(move || {
            inner.ready()?;
            let person = inner.texts.person(&to);
            let before = inner.texts.newest_row().ok_or(Refused::Unavailable)?;
            Ok((service_for(&to, &person), before))
        })
        .await?;
        self.store()
            .asked(&request.id, now_ms())
            .map_err(|_| Refused::Unavailable)?;

        let given = self
            .messages
            .send(&request.to, &request.text, service)
            .await;
        let (ending, answer) = match given {
            Err(ScriptError::NotAllowed) => {
                let _ = self.store().found(Automation::Denied);
                (Ending::NotAsked, Err(Refused::NeedsAutomation))
            }
            Err(ScriptError::NoAccount) => (Ending::NotAsked, Err(Refused::NoAccount)),
            // Messages accepts what it cannot deliver, and can fail after it has sent: only its row says.
            Ok(()) | Err(ScriptError::Unknown) => self.confirm(&request, before).await,
        };
        // Left as `Asked` if this fails, which is never sent again.
        let _ = self.store().ended(&request.id, ending);
        answer
    }

    async fn confirm(
        self: &Arc<Self>,
        request: &Request,
        before: i64,
    ) -> (Ending, Result<Answer, Refused>) {
        let started = Instant::now();
        let mut sent_at = None;
        loop {
            let (inner, to, text) = (self.clone(), request.to.clone(), request.text.clone());
            let row = tokio::task::spawn_blocking(move || inner.texts.sent(before, &to, &text))
                .await
                .ok()
                .flatten();
            match row {
                Some(row) if row.failed => {
                    return (Ending::NotDelivered, Err(Refused::NotDelivered))
                }
                Some(row) if row.delivered => return (Ending::Delivered, Ok(Answer::Delivered)),
                Some(row) if row.sent => {
                    sent_at.get_or_insert_with(Instant::now);
                }
                _ => {}
            }
            if sent_at.is_some_and(|at: Instant| at.elapsed() >= self.timing.delivered) {
                return (Ending::Sent, Ok(Answer::Sent));
            }
            if sent_at.is_none() && started.elapsed() >= self.timing.sent {
                return (Ending::Asked, Ok(Answer::Unconfirmed));
            }
            tokio::time::sleep(self.timing.look).await;
        }
    }
}

impl From<ScriptError> for Refused {
    fn from(error: ScriptError) -> Self {
        match error {
            ScriptError::NotAllowed => Self::NeedsAutomation,
            ScriptError::NoAccount => Self::NoAccount,
            ScriptError::Unknown => Self::Unavailable,
        }
    }
}

/// The service their conversation already uses; iMessage when there is none, and always for an email address.
fn service_for(to: &str, person: &Person) -> Service {
    match person.service.as_deref() {
        Some("SMS" | "RCS") if to.starts_with('+') => Service::Sms,
        _ => Service::IMessage,
    }
}

async fn blocking<A: Send + 'static>(
    work: impl FnOnce() -> Result<A, Refused> + Send + 'static,
) -> Result<A, Refused> {
    tokio::task::spawn_blocking(work)
        .await
        .unwrap_or(Err(Refused::Unavailable))
}
