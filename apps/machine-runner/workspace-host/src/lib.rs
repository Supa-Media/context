//! Device host for a selected set of notes. No job runner, listeners,
//! persisted consent or cloud registration. One Host per authenticated connection.
//! The transport must drop Host on disconnect and recheck Consent::allowed before
//! forwarding a buffered reply.
use context_engine::{Command, Engine, Error, Role};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    path::Path,
    sync::{Arc, Mutex, MutexGuard},
};
use uuid::Uuid;

/// Routing fields come from the trusted relay, never from the reader's command.
/// The relay correlates replies using request_id. Only command is raw JSON.
#[derive(Clone, Copy)]
pub struct Request<'a> {
    pub request_id: &'a str,
    pub actor: &'a str,
    pub machine: &'a str,
    pub workspace: &'a str,
    pub grant: &'a str,
    pub command: &'a str,
}

struct Reader {
    actor: String,
    grant: String,
}

enum State {
    Off,
    Sharing(Reader),
    Disconnected,
}

/// Local controls only. Nothing on the wire can authorize sharing.
#[derive(Clone)]
pub struct Consent(Arc<Mutex<State>>);

fn valid(id: &str) -> bool {
    !id.is_empty() && id.len() <= 256 && id.trim() == id && !id.chars().any(char::is_control)
}

impl Consent {
    /// Each approval replaces any earlier reader, even for the same actor.
    pub fn approve(&self, actor: &str) -> Option<String> {
        let mut state = self.0.lock().ok()?;
        if matches!(*state, State::Disconnected) || !valid(actor) {
            return None;
        }
        let grant = Uuid::new_v4().simple().to_string();
        *state = State::Sharing(Reader {
            actor: actor.into(),
            grant: grant.clone(),
        });
        Some(grant)
    }

    pub fn revoke(&self) {
        if let Ok(mut state) = self.0.lock() {
            if matches!(*state, State::Sharing(_)) {
                *state = State::Off;
            }
        }
    }

    pub fn allowed(&self, actor: &str, grant: &str) -> bool {
        self.authorize(actor, grant).is_ok()
    }

    fn authorize(&self, actor: &str, grant: &str) -> context_engine::Result<MutexGuard<'_, State>> {
        let state = self.0.lock().map_err(|_| Error::Forbidden)?;
        match &*state {
            State::Sharing(reader) if reader.actor == actor && reader.grant == grant => Ok(state),
            _ => Err(Error::Forbidden),
        }
    }
}

pub struct Host {
    machine: String,
    workspace: String,
    engine: Arc<Mutex<Engine>>,
    roots: Option<HashSet<String>>,
    editable: bool,
    consent: Consent,
}

impl Host {
    /// The directory and its opaque routing IDs are selected locally once.
    pub fn open(
        path: impl AsRef<Path>,
        machine: &str,
        workspace: &str,
    ) -> context_engine::Result<(Self, Consent)> {
        if !valid(machine) || !valid(workspace) {
            return Err(Error::Forbidden);
        }
        Self::bind(
            Arc::new(Mutex::new(Engine::open_read_only(path)?)),
            machine,
            workspace,
            None,
            false,
        )
    }

    pub fn selected(
        engine: Engine,
        machine: &str,
        workspace: &str,
        roots: HashSet<String>,
    ) -> context_engine::Result<(Self, Consent)> {
        Self::selected_writer(Arc::new(Mutex::new(engine)), machine, workspace, roots)
    }

    /// A read grant on the same serialized engine used by the local owner.
    pub fn selected_writer(
        engine: Arc<Mutex<Engine>>,
        machine: &str,
        workspace: &str,
        roots: HashSet<String>,
    ) -> context_engine::Result<(Self, Consent)> {
        Self::bind(engine, machine, workspace, Some(roots), false)
    }

    /// Only the local owner chooses this mode. The wire cannot change it.
    pub fn editable(
        engine: Arc<Mutex<Engine>>,
        machine: &str,
        workspace: &str,
        roots: HashSet<String>,
    ) -> context_engine::Result<(Self, Consent)> {
        Self::bind(engine, machine, workspace, Some(roots), true)
    }

    fn bind(
        engine: Arc<Mutex<Engine>>,
        machine: &str,
        workspace: &str,
        roots: Option<HashSet<String>>,
        editable: bool,
    ) -> context_engine::Result<(Self, Consent)> {
        if !valid(machine) || !valid(workspace) {
            return Err(Error::Forbidden);
        }
        if let Some(ids) = &roots {
            if ids.is_empty()
                || engine
                    .lock()
                    .map_err(|_| Error::Forbidden)?
                    .read_shared(ids, Command::List { parent: None })?
                    .as_array()
                    .map(Vec::len)
                    != Some(ids.len())
            {
                return Err(Error::Forbidden);
            }
        }
        let consent = Consent(Arc::new(Mutex::new(State::Off)));
        let host = Self {
            machine: machine.into(),
            workspace: workspace.into(),
            engine,
            roots,
            editable,
            consent: consent.clone(),
        };
        Ok((host, consent))
    }

    pub fn handle(&mut self, req: Request<'_>) -> (u16, Value) {
        if req.machine != self.machine
            || req.workspace != self.workspace
            || !self.consent.allowed(req.actor, req.grant)
        {
            return (403, Value::Null);
        }
        if !valid(req.request_id) {
            return (400, Value::Null);
        }
        if req.command.len() > 65536 {
            return (413, Value::Null);
        }
        let Ok(command) = serde_json::from_str::<Command>(req.command) else {
            return (400, Value::Null);
        };
        let write = match command {
            Command::List { .. } | Command::Read { .. } => false,
            Command::Query { ref text, .. }
                if text.as_ref().is_some_and(|s| !s.trim().is_empty()) =>
            {
                false
            }
            Command::Create { .. }
            | Command::Save { .. }
            | Command::Move { .. }
            | Command::Delete { .. }
                if self.editable =>
            {
                true
            }
            _ => return (403, Value::Null),
        };
        // A request could have lost access while waiting its turn. Do not
        // hold the consent lock while queued or waiting to enter SQLite.
        let Ok(mut engine) = self.engine.lock() else {
            return (503, Value::Null);
        };
        if !self.consent.allowed(req.actor, req.grant) {
            return (403, Value::Null);
        }
        let result = match &self.roots {
            Some(roots) if write => engine.write_shared(roots, command, || {
                self.consent.authorize(req.actor, req.grant)
            }),
            Some(roots) => engine.read_shared(roots, command),
            None => engine.execute(Role::Guest, command),
        };
        drop(engine);
        if !self.consent.allowed(req.actor, req.grant) {
            return (403, Value::Null);
        }
        match result {
            Ok(value) => (200, json!({"result":value})),
            Err(Error::NotFound | Error::Forbidden) => (404, Value::Null),
            Err(Error::Invalid(_)) => (400, Value::Null),
            Err(Error::Conflict(_)) => (409, Value::Null),
            Err(_) => (503, Value::Null),
        }
    }
}

impl Drop for Host {
    fn drop(&mut self) {
        if let Ok(mut state) = self.consent.0.lock() {
            *state = State::Disconnected;
        }
    }
}
