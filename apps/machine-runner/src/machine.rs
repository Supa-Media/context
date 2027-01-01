//! The runner's state while it is up: the effective rules, the ledger, the
//! running runs, and what to do with each message from the gateway.
//!
//! Lives across reconnects. A dropped socket does not stop a running run; its
//! steps queue, its result is kept on disk, and the next hello lists it so the
//! job resumes rather than restarts. The `welcome` that answers the hello says
//! which runs the workspace object still wants; the runner cancels the rest.

use crate::boxes::{self, room::Room, Size};
use crate::limits::{utc_offset_minutes, Ledger};
use crate::protocol::*;
use crate::rules::{self, Refused, Snapshot};
use crate::run::{self, RunContext, RunInput};
use crate::state::{write_private, State};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::sync::{mpsc, oneshot, Mutex};

mod nodes;

/// A sign-in from the app waiting for its code, by tool: its id and where the code goes.
type SignIns = HashMap<Tool, (String, oneshot::Sender<String>)>;

pub struct Inner {
    pub rules: Rules,
    pub ledger: Ledger,
    pub running: HashMap<String, mpsc::Sender<RunInput>>,
    /// The turns and helpers among them, by run id: the `jobId` a newer part of which replaces them.
    pub nodes: HashMap<String, String>,
    /// On a server, the size of each run's box, by run id.
    pub sizes: HashMap<String, Size>,
    pub facts: MachineFacts,
    pub slots: SlotCounts,
    pub utc_offset_minutes: i32,
}

#[derive(Clone)]
pub struct Machine {
    pub state: State,
    pub inner: Arc<Mutex<Inner>>,
    pub out: mpsc::Sender<RunnerMsg>,
    pub runner_exe: PathBuf,
    pub name: String,
    /// The machine's key is in the keeper's account, not this one (`keeper.rs`). Without that no bot, turn or helper is
    /// taken.
    pub key_apart: bool,
    /// This process talks to a keeper, which signs for it.
    pub by_keeper: bool,
    /// This computer is a server that runs everything in boxes (`boxes.rs`), and what fits.
    pub room: Option<Room>,
    /// Who opens a run's forwarder, if anybody.
    pub logins: Option<crate::logins::Source>,
    /// The workspaces kept here, in a runner that is one process; the keeper has them otherwise (`host.rs`).
    pub host: Option<crate::host::Host>,
    sign_ins: Arc<Mutex<SignIns>>,
    /// One `auth status` at a time: several at once can race the tool's own token refresh.
    probe: Arc<Mutex<()>>,
    /// The tools being installed from the app now: one install per tool at a time.
    installs: Arc<Mutex<std::collections::HashSet<Tool>>>,
    /// Whether the current connection's welcome advertised `healthStatusV1`; reset on every connect and close.
    health_allowed: Arc<AtomicBool>,
    /// The latest health sample and the previous counters it compares against.
    health: Arc<Mutex<crate::health::HealthSampler>>,
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// What a goodbye means for the runner.
#[derive(Debug, PartialEq, Eq)]
pub enum Stop {
    /// Keep dialling.
    No,
    /// Do not reconnect, for this reason.
    Goodbye(GoodbyeReason),
}

impl Machine {
    pub fn new(
        state: State,
        facts: MachineFacts,
        out: mpsc::Sender<RunnerMsg>,
        runner_exe: PathBuf,
        name: String,
    ) -> Machine {
        let slots = crate::slots::advise(facts.memory_mb, facts.cores);
        let rules = rules::effective(&state.rules(), &state.local(), slots.most);
        let utc = utc_offset_minutes(rules.limits.time_zone.as_deref());
        let ledger = state.ledger();
        Machine {
            inner: Arc::new(Mutex::new(Inner {
                rules,
                ledger,
                running: HashMap::new(),
                nodes: HashMap::new(),
                sizes: HashMap::new(),
                facts,
                slots,
                utc_offset_minutes: utc,
            })),
            state,
            out,
            runner_exe,
            name,
            key_apart: false,
            by_keeper: false,
            room: None,
            logins: crate::logins::source(),
            host: None,
            sign_ins: Arc::new(Mutex::new(HashMap::new())),
            probe: Arc::new(Mutex::new(())),
            installs: Arc::new(Mutex::new(std::collections::HashSet::new())),
            health_allowed: Arc::new(AtomicBool::new(false)),
            health: Arc::new(Mutex::new(crate::health::HealthSampler::default())),
        }
    }

    /// Runs this runner still holds: running, or finished with a result kept.
    fn held_runs(&self, inner: &Inner) -> Vec<HeldRun> {
        let mut held = vec![];
        for entry in std::fs::read_dir(self.state.runs_dir())
            .into_iter()
            .flatten()
            .flatten()
        {
            let id = entry.file_name().to_string_lossy().to_string();
            let Some(r) = run::load_record(&self.state, &id) else {
                continue;
            };
            let alive = inner.running.contains_key(&id);
            if alive || run::result_path(&self.state, &id).exists() {
                held.push(HeldRun {
                    run_id: id,
                    alive,
                    session: Some(r.session).filter(|s| !s.is_empty()),
                    last_step: Some(r.last_step),
                });
            }
        }
        held.sort_by_key(|h| !h.alive);
        held.truncate(MOST_RUNS);
        held
    }

    pub async fn hello(&self, machine_id: &str, nonce: &str) -> anyhow::Result<RunnerMsg> {
        let inner = self.inner.lock().await;
        let mut facts = inner.facts.clone();
        facts.repos = Some(crate::facts::repos_in(&inner.rules.folders)).filter(|r| !r.is_empty());
        let takes = Some(self.key_apart).filter(|apart| *apart);
        (facts.bot_runs, facts.turn_runs, facts.helper_runs) = (takes, takes, takes);
        facts.hosts = self.host.as_ref().map(|_| true);
        facts.sized_runs = self.room.map(|_| true);
        facts.environments = facts.sized_runs;
        facts.keeps_mb = self.room.map(|_| boxes::room::KEEPS_MB);
        Ok(RunnerMsg::Hello(Box::new(Hello {
            protocol: PROTOCOL_VERSION,
            machine_id: machine_id.to_string(),
            // The keeper signs what it sends on; the key is not in this account.
            signature: if self.by_keeper {
                String::new()
            } else {
                self.state.sign(&hello_signing_text(machine_id, nonce))?
            },
            runner: env!("CARGO_PKG_VERSION").to_string(),
            facts,
            slots: inner.slots,
            runs: self.held_runs(&inner),
        })))
    }

    /// Nothing under way: no job, no install. A runner may restart itself into an update only then.
    pub async fn idle(&self) -> bool {
        self.inner.lock().await.running.is_empty() && self.installs.lock().await.is_empty()
    }

    /// The runner's own health opt-in (`local.json` `healthReports`); off by default.
    pub fn health_enabled(&self) -> bool {
        self.state.local().health_reports
    }

    /// Whether this connection's welcome allowed `healthV1` frames.
    pub fn health_allowed(&self) -> bool {
        self.health_allowed.load(Ordering::Relaxed)
    }

    /// A welcome sets the permission; a new connection starts without it until a welcome advertises it.
    pub fn set_health_grant(&self, allowed: bool) {
        self.health_allowed.store(allowed, Ordering::Relaxed);
    }

    /// Take a health sample now only when the current connection's capability and the runner's own flag are both on.
    /// The tick runs every 30 seconds while connected. Check the connection flag first, so a legacy connection does
    /// not read local.json on every tick.
    pub async fn tick_health(&self) {
        if !self.health_allowed() || !self.health_enabled() {
            return;
        }
        self.health.lock().await.sample(now_ms());
    }

    /// Forget the previous sample and counters, so a reconnect does not compare across the gap.
    pub async fn reset_health_sampling(&self) {
        self.health.lock().await.reset();
    }

    pub async fn status(&self) -> Status {
        let inner = self.inner.lock().await;
        let now = now_ms();
        let free = crate::facts::memory().available_mb;
        let tools: Vec<ToolFact> = inner
            .facts
            .tools
            .iter()
            .filter(|t| t.name == "claude" || t.name == "codex")
            .cloned()
            .collect();
        let any_installed = tools.iter().any(|t| t.installed);
        // A server has no login of its own to be without: each run brings its environment's.
        let any_ready = self.room.is_some()
            || [Tool::Claude, Tool::Codex]
                .iter()
                .any(|t| inner.rules.tools.contains(t) && crate::facts::ready(&inner.facts, *t));
        let paused_until = [Tool::Claude, Tool::Codex]
            .iter()
            .filter_map(|t| inner.ledger.paused_until_ms(*t))
            .filter(|u| *u > now)
            .min();
        let not_ready = if !any_installed {
            Some(NotReady::NoTool)
        } else if !any_ready {
            Some(NotReady::SignedOut)
        } else if free < crate::slots::MIN_FREE_MB {
            Some(NotReady::Memory)
        } else if paused_until.is_some() && inner.rules.limits.pause_near_plan_limit {
            Some(NotReady::Paused)
        } else {
            None
        };
        Status {
            ready: not_ready.is_none(),
            not_ready,
            busy: inner.running.len() as u32,
            free_memory_mb: free,
            paused_until,
            tools: Some(tools),
            // load, freeDiskMb and healthV1 are new fields: only a server that advertises healthStatusV1
            // accepts them; an old strict server rejects every unknown field and would close the connection.
            load: if self.health_allowed() {
                crate::facts::load_average()
            } else {
                None
            },
            free_disk_mb: if self.health_allowed() {
                crate::facts::free_disk_mb()
            } else {
                None
            },
            health_v1: if self.health_allowed() && self.health_enabled() {
                self.health.lock().await.latest()
            } else {
                None
            },
        }
    }

    async fn set_rules(&self, rules: Rules) {
        let _ = self.state.save_rules(&rules);
        let mut inner = self.inner.lock().await;
        inner.rules = rules::effective(&rules, &self.state.local(), inner.slots.most);
        inner.utc_offset_minutes = utc_offset_minutes(inner.rules.limits.time_zone.as_deref());
    }

    pub async fn handle(&self, msg: ServerMsg) -> Stop {
        match msg {
            ServerMsg::Challenge(_) => {}
            ServerMsg::Welcome(w) => {
                let allowed = w.health_status_v1 == Some(true);
                self.set_health_grant(allowed);
                let mut m = self.state.machine();
                if m.machine_id != w.machine_id || w.name.as_ref().is_some_and(|n| *n != m.name) {
                    m.machine_id = w.machine_id.clone();
                    if let Some(n) = w.name.clone() {
                        m.name = n;
                    }
                    let _ = self.state.save_machine(&m);
                }
                self.set_rules(w.rules).await;
                self.keep_only(&w.keep_runs).await;
                // Take the first sample after the welcome has applied its keep-list, so a slow collector never
                // delays forgetting runs on reconnect.
                if allowed {
                    self.tick_health().await;
                }
            }
            ServerMsg::Rules(r) => self.set_rules(r.rules).await,
            ServerMsg::Assign(a) => self.assign(*a).await,
            ServerMsg::Message(m) => {
                let (run_id, id, ack) = (m.run_id.clone(), m.message_id.clone(), m.ack);
                if !self.input(&run_id, RunInput::Mail(m)).await && ack == Some(true) {
                    self.nobody_reads(run_id, id).await;
                }
            }
            ServerMsg::Mail(m) => {
                // Held for the session on this machine; the note already has the line.
                if let Err(e) = crate::mailbox::keep(&self.state, &m) {
                    eprintln!("could not keep mail: {e:#}");
                }
            }
            ServerMsg::Interrupt(i) => {
                let (run_id, id, ack) = (i.run_id.clone(), i.message_id.clone(), i.ack);
                if !self.input(&run_id, RunInput::Interrupt(i)).await && ack == Some(true) {
                    self.nobody_reads(run_id, id).await;
                }
            }
            ServerMsg::Cancel(c) => {
                if !self.input(&c.run_id, RunInput::Cancel).await {
                    // Nothing running by that id: forget any held result too.
                    self.forget_run(&c.run_id);
                }
            }
            ServerMsg::CheckRun(c) => self.check_run(c).await,
            ServerMsg::SignIn(s) => self.sign_in(s).await,
            ServerMsg::Install(i) => self.install(i).await,
            ServerMsg::Host(ask) => {
                if let Some(host) = &self.host {
                    host.answer(ask, self.out.clone());
                }
            }
            ServerMsg::Goodbye(g) => return Stop::Goodbye(g.reason),
        }
        Stop::No
    }

    /// The owner signing a tool in from the app (`sign_in.rs`): a start, or the code for the one waiting.
    async fn sign_in(&self, s: SignIn) {
        let refuse = |why: &str| {
            RunnerMsg::SignInState(SignInState {
                sign_in_id: s.sign_in_id.clone(),
                tool: s.tool,
                state: SignInStep::Failed,
                url: None,
                user_code: None,
                error: Some(why.to_string()),
            })
        };
        if self.room.is_some() {
            // It would be a login on the server, which no run could use.
            let _ = self
                .out
                .send(refuse(
                    "This server uses the logins saved in the bot's environment.",
                ))
                .await;
            return;
        }
        let mut held = self.sign_ins.lock().await;
        if let Some(code) = s.code.clone() {
            match held.remove(&s.tool) {
                Some((id, tx)) if id == s.sign_in_id => {
                    let _ = tx.send(code);
                }
                other => {
                    if let Some(kept) = other {
                        held.insert(s.tool, kept);
                    }
                    drop(held);
                    let _ = self
                        .out
                        .send(refuse("This sign-in has ended. Start again."))
                        .await;
                }
            }
            return;
        }
        let Some((name, args)) = crate::sign_in::command(s.tool) else {
            drop(held);
            let _ = self
                .out
                .send(refuse("This tool can't be signed in from the app yet."))
                .await;
            return;
        };
        let Some(program) = crate::facts::tool_path(name) else {
            drop(held);
            let _ = self
                .out
                .send(refuse("It isn't installed on this computer."))
                .await;
            return;
        };
        // A newer sign-in replaces an older one: dropping its sender ends it.
        let (tx, rx) = oneshot::channel();
        held.insert(s.tool, (s.sign_in_id.clone(), tx));
        drop(held);
        eprintln!("sign-in {}: started for {}", s.sign_in_id, s.tool.name());
        let me = self.clone();
        tokio::spawn(async move {
            let (id, tool) = (s.sign_in_id, s.tool);
            let ok = crate::sign_in::run(program, args, id.clone(), tool, rx, me.out.clone()).await;
            {
                let mut held = me.sign_ins.lock().await;
                if held.get(&tool).is_some_and(|(held_id, _)| *held_id == id) {
                    held.remove(&tool);
                }
            }
            eprintln!("sign-in {id}: {}", if ok { "done" } else { "ended" });
            me.recheck(tool).await;
            let status = me.status().await;
            let _ = me.out.send(RunnerMsg::Status(status)).await;
        });
    }

    /// The owner installing a tool from the app (`install.rs`). A second ask
    /// while one runs is refused; the first one reports.
    async fn install(&self, i: Install) {
        let boxed = self.room.is_some();
        if boxed || !self.installs.lock().await.insert(i.tool) {
            let why = if boxed {
                "This server's tools are in its boxes already."
            } else {
                "It's already being installed."
            };
            let _ = self
                .out
                .send(RunnerMsg::InstallState(InstallState {
                    install_id: i.install_id,
                    tool: i.tool,
                    state: InstallStep::Failed,
                    step: None,
                    percent: None,
                    version: None,
                    error: Some(why.into()),
                }))
                .await;
            return;
        }
        eprintln!("install {}: started for {}", i.install_id, i.tool.name());
        let me = self.clone();
        tokio::spawn(async move {
            let ok = crate::install::run(i.install_id.clone(), i.tool, me.out.clone()).await;
            me.installs.lock().await.remove(&i.tool);
            eprintln!(
                "install {}: {}",
                i.install_id,
                if ok.is_some() { "done" } else { "failed" }
            );
            me.recheck(i.tool).await;
            let status = me.status().await;
            let _ = me.out.send(RunnerMsg::Status(status)).await;
        });
    }

    /// Asks a tool again whether it is signed in, one ask at a time, and keeps the answer.
    pub async fn recheck(&self, tool: Tool) {
        if self.room.is_some() {
            return;
        }
        let _one = self.probe.lock().await;
        let state = crate::facts::cli_state(tool.name()).await;
        let mut inner = self.inner.lock().await;
        for fact in inner
            .facts
            .tools
            .iter_mut()
            .filter(|t| t.name == tool.name())
        {
            fact.installed = state != crate::facts::ToolState::Missing;
            fact.signed_in = state == crate::facts::ToolState::SignedIn;
        }
    }

    /// After a welcome: cancel runs the workspace object no longer wants,
    /// forget their records, and send again the results it still wants.
    async fn keep_only(&self, keep: &[String]) {
        let held = {
            let inner = self.inner.lock().await;
            self.held_runs(&inner)
        };
        for h in held {
            if keep.contains(&h.run_id) {
                if !h.alive {
                    if let Some(r) = self.kept_result(&h.run_id) {
                        let _ = self.out.send(RunnerMsg::Result(r)).await;
                    }
                }
            } else if h.alive {
                self.input(&h.run_id, RunInput::Cancel).await;
            } else {
                self.forget_run(&h.run_id);
            }
        }
    }

    fn forget_run(&self, run_id: &str) {
        if valid_id(run_id) {
            let _ = std::fs::remove_dir_all(self.state.run_dir(run_id));
        }
    }

    /// Hands an input to a running run; false when no run has that id.
    async fn input(&self, run_id: &str, input: RunInput) -> bool {
        let tx = self.inner.lock().await.running.get(run_id).cloned();
        match tx {
            Some(tx) => tx.send(input).await.is_ok(),
            None => false,
        }
    }

    /// Whether anyone is at the computer, read only when the `when` rule asks
    /// (`away`): a few short commands, run before the lock is taken. A rule
    /// that turns to `away` in between meets `UNREAD`, which is in use.
    async fn presence_for_assign(&self) -> crate::idle::Presence {
        let when = self.inner.lock().await.rules.when();
        if when == When::Away {
            crate::idle::presence().await
        } else {
            crate::idle::Presence::UNREAD
        }
    }

    /// Where the computer stands under `when: away`, or None under another rule.
    pub async fn away_standing(&self) -> Option<crate::idle::Standing> {
        let when = self.inner.lock().await.rules.when();
        if when != When::Away {
            return None;
        }
        Some(crate::idle::standing(&crate::idle::presence().await))
    }

    /// Whether the server's disk takes one more run.
    fn disk_has_room(&self) -> bool {
        let enough = boxes::disk::of(&self.state.dir) == boxes::disk::Left::Enough;
        if !enough {
            eprintln!("the disk is nearly full: no new run starts until there is room");
        }
        enough
    }

    async fn assign(&self, a: Assign) {
        let replaced = !a.is_node() || self.replace(&a.job_id).await;
        let presence = self.presence_for_assign().await;
        // Somebody else's bot starts only where it can be held to a folder of its own (`confine.rs`).
        let unheld = if crate::confine::needed(&a) {
            crate::confine::missing(a.tool).await
        } else {
            None
        };
        let logins = self.logins.clone();
        let mut inner = self.inner.lock().await;
        let ids: Vec<String> = inner.running.keys().cloned().collect();
        let now = now_ms();
        inner.ledger.clear_expired(now);
        let work = (a.folder == rules::WORK_FOLDER)
            .then(|| rules::ready_work_dir(&self.state.local()))
            .flatten();
        let checked = rules::check(
            &inner.rules,
            &a,
            &Snapshot {
                now_ms: now,
                running: inner.running.len() as u32,
                running_runs: &ids,
                available_mb: crate::facts::memory().available_mb,
                claude_ready: crate::facts::ready(&inner.facts, Tool::Claude)
                    || crate::logins::brings(&a, Tool::Claude),
                codex_ready: crate::facts::ready(&inner.facts, Tool::Codex)
                    || crate::logins::brings(&a, Tool::Codex),
                ledger: &inner.ledger,
                utc_offset_minutes: inner.utc_offset_minutes,
                work: work.as_deref(),
                presence,
                box_fits: self.room.map(|room| {
                    let sizes: Vec<Size> = inner.sizes.values().copied().collect();
                    let most = self
                        .state
                        .local()
                        .max_slots
                        .map_or(MOST_RUNS, |n| n as usize);
                    sizes.len() < most.min(MOST_RUNS)
                        && self.disk_has_room()
                        && room.fits(&sizes, Size::of(&a), crate::facts::memory().available_mb)
                }),
            },
        );
        let checked = checked.and_then(|root| {
            if (a.is_bot() || a.is_node()) && !self.key_apart {
                eprintln!(
                    "run {}: this computer takes no bots, turns or helpers: {KEY_IN_REACH}",
                    a.run_id
                );
                return Err(Refused {
                    code: RefusalCode::NotReady,
                    until: None,
                });
            }
            if !replaced {
                return Err(Refused {
                    code: RefusalCode::Busy,
                    until: None,
                });
            }
            let refused = |code| Refused { code, until: None };
            if crate::logins::refused(&a, logins.as_ref())
                || boxes::turned_away(&a, self.room.is_some())
            {
                return Err(refused(RefusalCode::NotReady));
            }
            if !crate::confine::needed(&a) {
                return Ok(root);
            }
            if let Some(why) = &unheld {
                eprintln!(
                    "run {}: somebody else's bot can't run here: {why}",
                    a.run_id
                );
                return Err(refused(RefusalCode::NotReady));
            }
            crate::confine::folder(&root, &a.job_id).ok_or(refused(RefusalCode::Folder))
        });
        let root = match checked {
            Ok(root) => root,
            Err(Refused { code, until }) => {
                drop(inner);
                eprintln!("run {}: refused ({code:?})", a.run_id);
                let _ = self
                    .out
                    .send(RunnerMsg::Refuse(Refuse {
                        run_id: a.run_id,
                        code,
                        until,
                    }))
                    .await;
                return;
            }
        };
        if !a.from_owner {
            let day = inner.ledger.day_of(now, inner.utc_offset_minutes);
            inner.ledger.count_others_run(day);
            let _ = self.state.save_ledger(&inner.ledger);
        }
        let (tx, rx) = mpsc::channel(32);
        inner.running.insert(a.run_id.clone(), tx);
        if a.is_node() {
            inner.nodes.insert(a.run_id.clone(), a.job_id.clone());
        }
        let local = self.state.local();
        let ctx = RunContext {
            state: self.state.clone(),
            allowed_commands: rules::allowed_commands(&local),
            machine_name: self.name.clone(),
            runner_exe: self.runner_exe.clone(),
            out: self.out.clone(),
            hidden: inner
                .rules
                .folders
                .iter()
                .map(PathBuf::from)
                .chain([self.state.dir.clone()])
                .collect(),
            logins,
            boxes: self.room.is_some(),
        };
        if self.room.is_some() {
            inner.sizes.insert(a.run_id.clone(), Size::of(&a));
        }
        drop(inner);
        let _ = self
            .out
            .send(RunnerMsg::Accept(Accept {
                run_id: a.run_id.clone(),
            }))
            .await;
        eprintln!(
            "run {}: {} {} part {} started with {}",
            a.run_id,
            match a.kind {
                Some(AssignKind::Bot) => "bot run",
                Some(AssignKind::Turn) => "turn",
                Some(AssignKind::Helper) => "helper",
                _ => "job",
            },
            a.job_id,
            a.part,
            a.tool.name()
        );
        let me = self.clone();
        tokio::spawn(async move { me.run(ctx, a, root, rx).await });
    }

    async fn run(self, ctx: RunContext, a: Assign, root: PathBuf, rx: mpsc::Receiver<RunInput>) {
        let (spent_tx, mut spent_rx) = mpsc::channel::<run::Spent>(8);
        let me = self.clone();
        let own = a.from_owner;
        let counter = tokio::spawn(async move {
            while let Some((ms, tokens)) = spent_rx.recv().await {
                let mut inner = me.inner.lock().await;
                let day = inner.ledger.day_of(now_ms(), inner.utc_offset_minutes);
                inner.ledger.add_time(day, ms, own);
                inner.ledger.add_tokens(day, tokens);
                let _ = me.state.save_ledger(&inner.ledger);
            }
        });
        let run_id = a.run_id.clone();
        let tool = a.tool;
        let result = run::run(ctx, a, root, rx, spent_tx).await;
        let _ = counter.await;
        if result.error.as_deref() == Some("planLimit") {
            let mut inner = self.inner.lock().await;
            inner.ledger.pause(tool, now_ms() + 60 * 60_000);
            let _ = self.state.save_ledger(&inner.ledger);
        }
        if let Ok(bytes) = serde_json::to_vec(&result) {
            let _ = write_private(&run::result_path(&self.state, &run_id), &bytes);
        }
        {
            let mut inner = self.inner.lock().await;
            inner.running.remove(&run_id);
            inner.nodes.remove(&run_id);
            inner.sizes.remove(&run_id);
        }
        eprintln!("run {run_id}: ended {:?}", result.outcome);
        let failed = result.outcome == Outcome::Failed;
        let _ = self.out.send(RunnerMsg::Result(result)).await;
        // A failed part may mean the tool signed out: ask it before the status goes, so the machine reads
        // "not ready" and the next part is refused there, not started and failed again.
        if failed {
            self.recheck(tool).await;
        }
        let status = self.status().await;
        let _ = self.out.send(RunnerMsg::Status(status)).await;
    }

    /// A plan signal from a tool: pause new work until the reset it names
    /// when the plan is used up, or nearly.
    pub async fn on_usage(&self, tool_of_run: Option<Tool>, u: &Usage) {
        let near = u.plan_limited == Some(true) || u.plan_utilization.unwrap_or(0.0) >= PAUSE_AT;
        if let (true, Some(reset), Some(tool)) = (near, u.plan_resets_at, tool_of_run) {
            let mut inner = self.inner.lock().await;
            if inner.rules.limits.pause_near_plan_limit {
                inner.ledger.pause(tool, reset);
                let _ = self.state.save_ledger(&inner.ledger);
            }
        }
    }

    pub fn tool_of(&self, run_id: &str) -> Option<Tool> {
        run::load_record(&self.state, run_id).and_then(|r| r.tool)
    }
}

/// Why bots are refused without a keeper.
pub const KEY_IN_REACH: &str =
    "they need the system service (`install.sh --service=system`, with sudo)";

/// What a hello and a welcome can name (`machineProtocol.schema.json`), so a server holds no more than Context knows of.
const MOST_RUNS: usize = 64;

/// How used a plan window must be before the machine stops taking work.
/// Claude Code warns from 75%; pausing there would idle a machine for days on
/// a weekly window, so the runner waits for 95% or a rejection.
pub const PAUSE_AT: f64 = 0.95;

#[cfg(test)]
mod tests;
