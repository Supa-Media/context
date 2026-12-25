//! Running the tool's process and feeding it mail, interrupts and cancels.
//!
//! Claude Code keeps one process for the run, reading user lines on stdin:
//! mail goes in as it arrives, an interrupt is its own control request. Codex
//! reads stdin once, so each turn is a process: mail waits for the turn to end
//! and becomes the next `exec resume`, an interrupt is SIGINT then the same.
//! Both start in their own process group so a cancel or a deadline stops
//! everything the agent started, not only the tool.

use crate::boxes::Boxed;
use crate::busy::Watch;
use crate::cli::CliEvent;
use crate::failures::{Calls, Failures};
use crate::logins::RunEnv;
use crate::protocol::{
    Assign, Delivered, DeliveredState, Outcome, RunPhase, RunState, RunnerMsg, Said, SaidKind,
    Session, Step, TokenUsage, Tool, Usage,
};
use crate::run::{deliver_text, interrupt_text, save_record, RunInput, RunRecord, Spent};
use crate::state::State;
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::mpsc;

pub enum Driver {
    Claude {
        exe: PathBuf,
        args: Vec<String>,
        cwd: PathBuf,
        /// The whole environment, for a run held to its folder (`confine.rs`); the runner's own when None.
        env: Option<Vec<(String, String)>>,
        first: String,
    },
    Codex {
        exe: PathBuf,
        cwd: PathBuf,
        runner_exe: PathBuf,
        grant_file: PathBuf,
        endpoint: String,
        network: bool,
        read_only: bool,
        thread: Option<String>,
        first: String,
    },
}

/// What to start, and the environment's logins it starts with (`logins.rs`). The run's forwarder closes when this goes.
pub struct Start {
    pub driver: Driver,
    pub logins: Option<RunEnv>,
    /// Where it runs, on a server.
    pub boxed: Option<Boxed>,
}

#[derive(Debug)]
pub struct DriveOutcome {
    pub outcome: Outcome,
    pub answer: String,
    pub error: Option<String>,
    pub failures: Failures,
}

/// How often spent time is handed to the ledger while a run goes.
const TICK: Duration = Duration::from_secs(30);
/// How long a tool that has given its answer may take to exit. Past it, whatever
/// it left running is killed and the answer stands: a backgrounded command that
/// keeps the output open must never hold a finished part to its deadline
/// (2026-11-05: a GitHub login job's one-time code waited 15 minutes, unsent).
/// The run's settings may name another wait (`RunSettings::after_answer_ms`).
const AFTER_ANSWER: Duration = Duration::from_secs(10);

fn after_answer(a: &Assign) -> Duration {
    a.settings
        .as_ref()
        .and_then(|s| s.after_answer_ms)
        .map(|ms| Duration::from_millis(ms.min(600_000)))
        .unwrap_or(AFTER_ANSWER)
}

pub async fn drive(
    start: Start,
    a: &Assign,
    inputs: &mut mpsc::Receiver<RunInput>,
    out: &mpsc::Sender<RunnerMsg>,
    record: &mut RunRecord,
    state: &State,
    spent: mpsc::Sender<Spent>,
) -> DriveOutcome {
    let deadline =
        tokio::time::Instant::now() + Duration::from_millis(a.deadline.saturating_sub(now_ms()));
    let mut sink = Sink {
        a,
        out,
        record,
        state,
        spent,
        started: Instant::now(),
        last_tick: Instant::now(),
        answer: String::new(),
        tokens: TokenUsage::default(),
        codex_prev: (0, 0),
        unreported_tokens: 0,
        last_word: Instant::now(),
        tool: None,
        boxed: start.boxed.as_ref(),
        watch: Watch::default(),
        messages: HashMap::new(),
        calls: Calls::default(),
    };
    let mut outcome = match start.driver {
        Driver::Claude {
            exe,
            args,
            cwd,
            env,
            first,
        } => {
            let place = (start.logins.as_ref(), start.boxed.as_ref());
            let started = spawn(&exe, &args, &cwd, true, false, env, place);
            claude(started, first, inputs, deadline, &mut sink).await
        }
        Driver::Codex {
            exe,
            cwd,
            runner_exe,
            grant_file,
            endpoint,
            network,
            read_only,
            thread,
            first,
        } => {
            let spec = CodexSpec {
                exe,
                cwd,
                runner_exe,
                grant_file,
                endpoint,
                network,
                read_only,
                place: (start.logins.as_ref(), start.boxed.as_ref()),
            };
            codex(spec, thread, first, inputs, deadline, &mut sink).await
        }
    };
    sink.tick(true).await;
    sink.over(inputs).await;
    if a.is_node() {
        outcome.failures = sink.calls.failures();
    }
    // Before the result is told: what the run left going is gone, and its next part finds the conversation.
    if let Some(boxed) = start.boxed {
        boxed.keep(&record.session);
        if boxed.wrote_too_much() {
            outcome.outcome = Outcome::Failed;
            outcome.error = Some("it wrote more than its share of the server's disk".into());
        }
        boxed.close().await;
    }
    outcome
}

struct Sink<'a> {
    a: &'a Assign,
    out: &'a mpsc::Sender<RunnerMsg>,
    record: &'a mut RunRecord,
    state: &'a State,
    spent: mpsc::Sender<Spent>,
    started: Instant,
    last_tick: Instant,
    answer: String,
    tokens: TokenUsage,
    codex_prev: (u64, u64),
    unreported_tokens: u64,
    /// When the tool last said anything or its processes were last seen at work, for `checkRun`.
    last_word: Instant,
    /// The tool's own process, once started.
    tool: Option<u32>,
    /// Its box, where the processes are, on a server.
    boxed: Option<&'a Boxed>,
    watch: Watch,
    /// Each message that asked for an `ack`, and what became of it: a repeat is answered again and never taken twice.
    messages: HashMap<String, DeliveredState>,
    calls: Calls,
}

impl Sink<'_> {
    /// Whether to take this message. A repeat of one that asked for an `ack` is answered as before instead.
    async fn takes(&mut self, id: &str, ack: Option<bool>) -> bool {
        match self.messages.get(id) {
            Some(state) if ack == Some(true) => {
                let state = *state;
                self.became(id, ack, state).await;
                false
            }
            _ => true,
        }
    }

    /// Says what became of a message, when its sender asked.
    async fn became(&mut self, id: &str, ack: Option<bool>, state: DeliveredState) {
        if ack != Some(true) {
            return;
        }
        self.messages.insert(id.into(), state);
        let _ = self
            .out
            .send(RunnerMsg::Delivered(Delivered {
                run_id: self.a.run_id.clone(),
                message_id: id.into(),
                state,
            }))
            .await;
    }

    /// A turn or a helper at work in silence (a long build, a test run) is said to be at work, so nobody takes it for
    /// stuck and stops it.
    async fn look(&mut self) {
        if !self.a.is_node() {
            return;
        }
        let tool = match self.boxed {
            Some(boxed) => boxed.process().await,
            None => self.tool,
        };
        let Some(tool) = tool else {
            return;
        };
        if self.watch.busy(tool).await {
            self.last_word = Instant::now();
            let usage = Usage {
                busy: Some(true),
                ..self.usage()
            };
            let _ = self.out.try_send(RunnerMsg::Usage(usage));
        }
    }

    async fn check(&mut self, ask_id: String) {
        self.look().await;
        let _ = self
            .out
            .send(RunnerMsg::RunState(RunState {
                ask_id,
                run_id: self.a.run_id.clone(),
                state: RunPhase::Running,
                idle_ms: Some(self.last_word.elapsed().as_millis() as u64),
            }))
            .await;
    }

    /// The tool is over: whatever was held for it, or is still on its way in, was read by nobody.
    async fn over(&mut self, inputs: &mut mpsc::Receiver<RunInput>) {
        let held: Vec<String> = self
            .messages
            .iter()
            .filter(|(_, s)| **s == DeliveredState::Queued)
            .map(|(id, _)| id.clone())
            .collect();
        for id in held {
            self.became(&id, Some(true), DeliveredState::Gone).await;
        }
        while let Ok(input) = inputs.try_recv() {
            let (id, ack) = match input {
                RunInput::Mail(m) => (m.message_id, m.ack),
                RunInput::Interrupt(i) => (i.message_id, i.ack),
                _ => continue,
            };
            if self.takes(&id, ack).await {
                self.became(&id, ack, DeliveredState::Gone).await;
            }
        }
    }

    fn usage(&self) -> Usage {
        Usage {
            run_id: self.a.run_id.clone(),
            wall_ms: self.started.elapsed().as_millis() as u64,
            tokens: Some(self.tokens.clone()),
            ..Default::default()
        }
    }

    /// The tool's words or thinking, for the chat's history: numbered with the steps, cut to what a frame carries,
    /// and best effort like a step (a full queue, offline, drops it).
    fn said(&mut self, kind: SaidKind, text: &str) {
        let text: String = text.trim().chars().take(4000).collect();
        if text.is_empty() {
            return;
        }
        self.record.last_step += 1;
        save_record(self.state, self.record);
        let _ = self.out.try_send(RunnerMsg::Said(Said {
            run_id: self.a.run_id.clone(),
            seq: self.record.last_step,
            kind,
            text,
            at: now_ms(),
        }));
    }

    /// Handles one event; returns the turn's end when it is one.
    async fn event(&mut self, ev: CliEvent) -> Option<(bool, Option<String>)> {
        self.last_word = Instant::now();
        match ev {
            CliEvent::Session(id) => {
                if !id.is_empty() && id != self.record.session {
                    self.record.session = id.clone();
                    save_record(self.state, self.record);
                    let _ = self
                        .out
                        .send(RunnerMsg::Session(Session {
                            run_id: self.a.run_id.clone(),
                            session: id,
                        }))
                        .await;
                }
            }
            CliEvent::Step(s) => {
                self.record.last_step += 1;
                self.calls.began(&s, self.record.last_step);
                save_record(self.state, self.record);
                let some = |v: String| Some(v).filter(|v| !v.is_empty());
                // Steps are best effort: a full queue (offline) drops them.
                let _ = self.out.try_send(RunnerMsg::Step(Step {
                    run_id: self.a.run_id.clone(),
                    seq: self.record.last_step,
                    tool: s.tool,
                    action: some(s.action),
                    target: some(s.target),
                    at: now_ms(),
                }));
            }
            CliEvent::CallFailed(id) => self.calls.failed(&id),
            CliEvent::Text(t) => {
                self.said(SaidKind::Text, &t);
                self.answer = t;
            }
            CliEvent::Thinking(t) => self.said(SaidKind::Thinking, &t),
            CliEvent::Usage {
                input,
                output,
                cache_read,
                cache_write,
                ..
            } => {
                let (input, output) = if self.a.tool == Tool::Codex {
                    let d = crate::codex::usage_delta(self.codex_prev, (input, output));
                    self.codex_prev = (input, output);
                    d
                } else {
                    (input, output)
                };
                let add = |v: &mut Option<u64>, n: u64| *v = Some(v.unwrap_or(0) + n);
                add(&mut self.tokens.input, input);
                add(&mut self.tokens.output, output);
                add(&mut self.tokens.cache_read, cache_read);
                add(&mut self.tokens.cache_write, cache_write);
                self.unreported_tokens += input + output;
                let _ = self.out.try_send(RunnerMsg::Usage(self.usage()));
            }
            CliEvent::Limit(l) => {
                let mut u = self.usage();
                u.plan_limited = Some(l.status == "rejected");
                u.plan_resets_at = l.resets_at.map(|s| s * 1000);
                u.plan_utilization = l.utilization.map(|x| x.clamp(0.0, 1.0));
                u.plan_window = l.window.map(|w| w.chars().take(32).collect());
                let _ = self.out.send(RunnerMsg::Usage(u)).await;
            }
            CliEvent::TurnDone { ok, text, error } => {
                if !text.trim().is_empty() {
                    self.answer = text;
                }
                return Some((ok, error));
            }
        }
        None
    }

    async fn tick(&mut self, force: bool) {
        let ms = self.last_tick.elapsed().as_millis() as u64;
        if ms > 0 && (force || ms >= TICK.as_millis() as u64) {
            self.last_tick = Instant::now();
            let _ = self
                .spent
                .send((ms, std::mem::take(&mut self.unreported_tokens)))
                .await;
        }
    }

    fn finish(&mut self, ok: bool, error: Option<String>) -> DriveOutcome {
        let outcome = match (ok, error.as_deref()) {
            (true, _) => Outcome::Finished,
            (false, Some("planLimit")) => Outcome::Limit,
            _ => Outcome::Failed,
        };
        DriveOutcome {
            outcome,
            answer: std::mem::take(&mut self.answer),
            error,
            failures: Failures::default(),
        }
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// The environment's logins a run starts with, and its box on a server.
type Place<'a> = (Option<&'a RunEnv>, Option<&'a Boxed>);

fn spawn(
    exe: &PathBuf,
    args: &[String],
    cwd: &PathBuf,
    stdin: bool,
    // Its complaints too, beside its events: Codex says there, and nowhere else, that a thread is gone.
    stderr: bool,
    env: Option<Vec<(String, String)>>,
    (logins, boxed): Place<'_>,
) -> std::io::Result<(Child, mpsc::Receiver<String>)> {
    let mut cmd = match boxed {
        Some(boxed) => boxed.command(exe, args, stdin, logins)?,
        None => {
            let mut cmd = Command::new(exe);
            cmd.args(args).current_dir(cwd);
            if let Some(env) = env {
                cmd.env_clear().envs(env);
            }
            if let Some(logins) = logins {
                logins.apply(&mut cmd);
            }
            cmd
        }
    };
    cmd.stdin(if stdin { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(if stderr {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .kill_on_drop(true);
    #[cfg(unix)]
    cmd.process_group(0);
    let mut child = cmd.spawn()?;
    let stdout = child.stdout.take().expect("piped stdout");
    let (tx, rx) = mpsc::channel(256);
    if let Some(stderr) = child.stderr.take() {
        tokio::spawn(forward(stderr, tx.clone()));
    }
    tokio::spawn(forward(stdout, tx));
    Ok((child, rx))
}

/// Stops the tool and everything it started.
async fn kill_group(child: &mut Child) {
    #[cfg(unix)]
    if let Some(pid) = child.id() {
        // SAFETY: signalling our own child's process group.
        unsafe {
            libc::killpg(pid as i32, libc::SIGKILL);
        }
    }
    let _ = child.start_kill();
    let _ = child.wait().await;
}

fn sigint(child: &Child) {
    #[cfg(unix)]
    if let Some(pid) = child.id() {
        // SAFETY: signalling our own child.
        unsafe {
            libc::kill(pid as i32, libc::SIGINT);
        }
    }
}

async fn forward(from: impl tokio::io::AsyncRead + Unpin, to: mpsc::Sender<String>) {
    let mut lines = BufReader::new(from).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        if to.send(line).await.is_err() {
            break;
        }
    }
}

/// False when the tool no longer reads.
async fn write_line(stdin: &mut Option<ChildStdin>, line: String) -> bool {
    if let Some(s) = stdin.as_mut() {
        if s.write_all(format!("{line}\n").as_bytes()).await.is_err() || s.flush().await.is_err() {
            *stdin = None;
        }
    }
    stdin.is_some()
}

fn written(took: bool) -> DeliveredState {
    if took {
        DeliveredState::Written
    } else {
        DeliveredState::Gone
    }
}

fn ended(outcome: Outcome, error: &str) -> DriveOutcome {
    DriveOutcome {
        outcome,
        answer: String::new(),
        error: Some(error.into()),
        failures: Failures::default(),
    }
}

async fn claude(
    started: std::io::Result<(Child, mpsc::Receiver<String>)>,
    first: String,
    inputs: &mut mpsc::Receiver<RunInput>,
    deadline: tokio::time::Instant,
    sink: &mut Sink<'_>,
) -> DriveOutcome {
    let Ok((mut child, mut lines)) = started else {
        return ended(Outcome::Failed, "the tool did not start");
    };
    sink.tool = child.id();
    let mut stdin = child.stdin.take();
    write_line(&mut stdin, crate::claude::user_line(&first)).await;
    // What to read once the interrupted step stops: (message id, whether it asked for an ack, words).
    let mut after_interrupt: Vec<Held> = vec![];
    let mut last: Option<(bool, Option<String>)> = None;
    let mut answered: Option<tokio::time::Instant> = None;
    let mut tick = tokio::time::interval(TICK);
    loop {
        tokio::select! {
            line = lines.recv() => {
                let Some(line) = line else { break };
                for ev in crate::claude::parse(&line) {
                    if let Some(done) = sink.event(ev).await {
                        if !after_interrupt.is_empty() {
                            // The interrupted turn ended; the same session reads the message next.
                            let next = std::mem::take(&mut after_interrupt);
                            let took = write_line(&mut stdin, crate::claude::user_line(&words(&next))).await;
                            for (id, ack, _) in next { sink.became(&id, ack, written(took)).await; }
                        } else {
                            last = Some(done);
                            stdin = None; // EOF: the tool exits after its turn.
                            answered = Some(tokio::time::Instant::now() + after_answer(sink.a));
                        }
                    }
                }
            }
            input = inputs.recv() => match input {
                Some(RunInput::Mail(m)) => {
                    if sink.takes(&m.message_id, m.ack).await {
                        let took = write_line(&mut stdin, crate::claude::user_line(&deliver_text(&m))).await;
                        sink.became(&m.message_id, m.ack, written(took)).await;
                    }
                }
                Some(RunInput::Interrupt(i)) => {
                    if sink.takes(&i.message_id, i.ack).await {
                        let took = write_line(&mut stdin, crate::claude::interrupt_line(&i.message_id)).await;
                        sink.became(&i.message_id, i.ack, if took { DeliveredState::Queued } else { DeliveredState::Gone }).await;
                        if took { after_interrupt.push((i.message_id.clone(), i.ack, interrupt_text(&i))); }
                    }
                }
                Some(RunInput::Check(ask)) => sink.check(ask).await,
                Some(RunInput::Cancel) | None => { kill_group(&mut child).await; return ended(Outcome::Cancelled, "cancelled"); }
            },
            _ = tokio::time::sleep_until(answered.unwrap_or(deadline)), if answered.is_some() => { kill_group(&mut child).await; break; }
            _ = tokio::time::sleep_until(deadline) => { kill_group(&mut child).await; return ended(Outcome::Limit, "the run reached its deadline"); }
            _ = tick.tick() => { sink.look().await; sink.tick(false).await }
        }
    }
    let _ = child.wait().await;
    match last {
        Some((ok, error)) => sink.finish(ok, error),
        None => ended(Outcome::Failed, "the tool exited without an answer"),
    }
}

/// A message held for the tool: its id, whether it asked for an ack, its words.
type Held = (String, Option<bool>, String);

fn words(held: &[Held]) -> String {
    held.iter()
        .map(|(_, _, text)| text.as_str())
        .collect::<Vec<_>>()
        .join("\n\n")
}

struct CodexSpec<'a> {
    exe: PathBuf,
    cwd: PathBuf,
    runner_exe: PathBuf,
    grant_file: PathBuf,
    endpoint: String,
    network: bool,
    read_only: bool,
    place: Place<'a>,
}

async fn codex(
    spec: CodexSpec<'_>,
    mut thread: Option<String>,
    first: String,
    inputs: &mut mpsc::Receiver<RunInput>,
    deadline: tokio::time::Instant,
    sink: &mut Sink<'_>,
) -> DriveOutcome {
    let mut prompt = first;
    // Waiting for the turn to end, then the next turn's prompt.
    let mut held: Vec<Held> = vec![];
    let mut tick = tokio::time::interval(TICK);
    loop {
        let args = crate::codex::args(&crate::codex::CodexPlan {
            workdir: &spec.cwd,
            resume_thread: thread.as_deref(),
            runner_exe: &spec.runner_exe,
            grant_file: &spec.grant_file,
            endpoint: &spec.endpoint,
            network: spec.network,
            read_only: spec.read_only,
            prompt: &prompt,
            prompt_on_stdin: sink.a.is_node(),
            brought: crate::logins::brings(sink.a, Tool::Codex),
            boxed: spec.place.1.is_some(),
            model: sink
                .a
                .settings
                .as_ref()
                .and_then(|s| s.codex_model.as_deref()),
        });
        let on_stdin = sink.a.is_node();
        let resumed = on_stdin && thread.is_some();
        let Ok((mut child, mut lines)) = spawn(
            &spec.exe, &args, &spec.cwd, on_stdin, resumed, None, spec.place,
        ) else {
            return ended(Outcome::Failed, "the tool did not start");
        };
        sink.tool = child.id();
        if let Some(mut stdin) = child.stdin.take() {
            // Written beside the loop, so a tool slow to read never holds up a cancel; dropped, it ends the prompt.
            let prompt = prompt.clone();
            tokio::spawn(async move {
                let _ = stdin.write_all(prompt.as_bytes()).await;
            });
        }
        for (id, ack, _) in std::mem::take(&mut held) {
            sink.became(&id, ack, DeliveredState::Written).await;
        }
        let mut interrupted = false;
        let mut done: Option<(bool, Option<String>)> = None;
        let mut answered: Option<tokio::time::Instant> = None;
        loop {
            tokio::select! {
                line = lines.recv() => {
                    let Some(line) = line else { break };
                    if resumed && crate::codex::thread_gone(&line) {
                        done = Some((false, Some("sessionGone".into())));
                    }
                    for ev in crate::codex::parse(&line) {
                        if let CliEvent::Session(id) = &ev { thread = Some(id.clone()); }
                        if let Some(d) = sink.event(ev).await {
                            done = Some(d);
                            answered = Some(tokio::time::Instant::now() + after_answer(sink.a));
                        }
                    }
                }
                input = inputs.recv() => match input {
                    Some(RunInput::Mail(m)) => if sink.takes(&m.message_id, m.ack).await {
                        sink.became(&m.message_id, m.ack, DeliveredState::Queued).await;
                        held.push((m.message_id.clone(), m.ack, deliver_text(&m)));
                    },
                    Some(RunInput::Interrupt(i)) => if sink.takes(&i.message_id, i.ack).await {
                        sink.became(&i.message_id, i.ack, DeliveredState::Queued).await;
                        held.push((i.message_id.clone(), i.ack, interrupt_text(&i)));
                        interrupted = true;
                        sigint(&child);
                    },
                    Some(RunInput::Check(ask)) => sink.check(ask).await,
                    Some(RunInput::Cancel) | None => { kill_group(&mut child).await; return ended(Outcome::Cancelled, "cancelled"); }
                },
                _ = tokio::time::sleep_until(answered.unwrap_or(deadline)), if answered.is_some() => { kill_group(&mut child).await; break; }
                _ = tokio::time::sleep_until(deadline) => { kill_group(&mut child).await; return ended(Outcome::Limit, "the run reached its deadline"); }
                _ = tick.tick() => { sink.look().await; sink.tick(false).await }
            }
        }
        let _ = child.wait().await;
        if thread.is_none() {
            return ended(Outcome::Failed, "the tool exited before starting a session");
        }
        // An interrupt goes in with whatever was already waiting for the turn to end.
        if interrupted {
            prompt = words(&held);
            continue;
        }
        match done {
            Some((true, _)) if !held.is_empty() => prompt = words(&held),
            Some((ok, error)) => return sink.finish(ok, error),
            None => return ended(Outcome::Failed, "the tool exited without an answer"),
        }
    }
}
