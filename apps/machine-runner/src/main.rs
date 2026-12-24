//! `context-machine`: lets Tex run jobs on this computer with the person's own
//! Claude Code and Codex, inside the folders and limits they set.

mod awake;
mod claude;
mod cli;
mod codex;
mod conn;
mod drive;
mod facts;
mod hook;
mod idle;
mod install;
mod join;
mod limits;
mod machine;
mod mailbox;
mod mcp_proxy;
mod pair;
mod protocol;
mod rules;
mod run;
mod service;
mod sign_in;
mod slots;
mod state;
mod update;
mod workdir;

use anyhow::{bail, Context, Result};
use clap::{Parser, Subcommand};
use state::State;
use std::path::PathBuf;
use std::time::Duration;

#[derive(Parser)]
#[command(
    name = "context-machine",
    version,
    about = "Let Tex run jobs on this computer with your own Claude Code and Codex"
)]
struct Args {
    /// The runner's own folder (default ~/.context-machine).
    #[arg(long, global = true, visible_alias = "data-dir")]
    dir: Option<PathBuf>,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Pair this computer with your Context account, with a short code.
    Pair {
        #[arg(long)]
        endpoint: Option<String>,
        /// What Tex calls this computer.
        #[arg(long)]
        name: Option<String>,
    },
    /// Connect and take jobs, in the foreground.
    Run {
        #[arg(long)]
        endpoint: Option<String>,
        /// A machine grant file (0600), for the Mac app, which pairs itself.
        #[arg(long)]
        grant_file: Option<PathBuf>,
        /// The workspace object's socket (wss://), from the pairing.
        #[arg(long)]
        socket_url: Option<String>,
        /// This machine's id, from the pairing.
        #[arg(long)]
        machine_id: Option<String>,
        /// Print one JSON status line per change, for the Mac app.
        #[arg(long)]
        status_json: bool,
        /// Do not keep the machine awake (the Mac app does it itself).
        #[arg(long)]
        no_keep_awake: bool,
        #[arg(long)]
        name: Option<String>,
    },
    /// What this runner knows: pairing, tools, slots, today's use.
    Status {
        #[arg(long)]
        json: bool,
    },
    /// Install or remove the background service (launchd or systemd --user).
    Service {
        #[command(subcommand)]
        action: ServiceAction,
    },
    /// Stop the background service.
    Stop,
    /// Update this runner to the newest release now, and restart the background service onto it.
    Update,
    /// Unpair: stop the service and delete the key, the grant and every run's files.
    Forget,
    /// Print this machine's public key (made on first use), and with --json its facts, for the Mac app to pair with.
    #[command(visible_alias = "identity")]
    Key {
        #[arg(long)]
        json: bool,
    },
    /// Join Context as a mail-only device for this session (a cloud VM): prints a code to approve with the Context
    /// `pair_device` action, and stays connected in the background.
    Join {
        #[arg(long)]
        endpoint: Option<String>,
        #[arg(long)]
        name: Option<String>,
        /// The background half: pair, then stay connected (started by `join` and the hooks).
        #[arg(long, hide = true)]
        daemon: bool,
    },
    /// What a Claude Code hook runs: SessionStart, UserPromptSubmit, PostToolUse, Stop or SessionEnd. Always exits 0.
    Hook {
        event: String,
        #[arg(long)]
        endpoint: Option<String>,
    },
    /// This device's mail.
    Mail {
        #[command(subcommand)]
        action: MailAction,
    },
    /// A stdio MCP server forwarding to Context with a run grant (Codex runs).
    #[command(hide = true)]
    McpProxy {
        #[arg(long)]
        grant_file: PathBuf,
        #[arg(long)]
        endpoint: String,
    },
}

#[derive(Subcommand)]
enum MailAction {
    /// Wait for mail, print it and exit: run it in the background, and it ends the moment mail arrives.
    /// Exits 3 with nothing printed when `--timeout` seconds pass first.
    Wait {
        #[arg(long)]
        timeout: Option<u64>,
    },
    /// Print mail not yet shown, and mark it shown.
    Read,
}

#[derive(Subcommand)]
enum ServiceAction {
    Install {
        /// A system unit that starts at boot with nobody logged in, for a server (Linux). Needs root to put in
        /// place: without it, prints the one `sudo` command to run.
        #[arg(long)]
        system: bool,
    },
    Uninstall {
        /// Remove the system unit instead of the per-user service.
        #[arg(long)]
        system: bool,
    },
}

/// The machine grant is dead: the owner disconnected this computer in Context,
/// or the gateway no longer knows it. `run` exits with `EXIT_GRANT_REFUSED`,
/// which is how the Mac app knows to forget its stored grant and pair again.
#[derive(Debug)]
pub(crate) struct GrantRefused;

impl std::fmt::Display for GrantRefused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("this machine was disconnected in Context; run `context-machine pair` to connect it again")
    }
}

impl std::error::Error for GrantRefused {}

/// `EXIT_GRANT_REFUSED` in the Mac app's `machineRunner.ts`.
pub(crate) const EXIT_GRANT_REFUSED: i32 = 3;

/// The exit code for an error: 3 for a refused grant, 1 for anything else.
fn exit_code(e: &anyhow::Error) -> i32 {
    if e.downcast_ref::<GrantRefused>().is_some() {
        EXIT_GRANT_REFUSED
    } else {
        1
    }
}

/// What a goodbye ends `run` with.
fn goodbye_error(reason: protocol::GoodbyeReason) -> anyhow::Error {
    use protocol::GoodbyeReason::*;
    match reason {
        Revoked => anyhow::Error::new(GrantRefused),
        Replaced => anyhow::anyhow!("another runner connected as this machine"),
        BadSignature => anyhow::anyhow!(
            "the gateway did not accept this machine's key; run `context-machine pair` again"
        ),
        Protocol => anyhow::anyhow!("the gateway did not understand this runner; update it"),
    }
}

#[tokio::main]
async fn main() {
    let args = Args::parse();
    if let Err(e) = real_main(args).await {
        eprintln!("context-machine: {e:#}");
        std::process::exit(exit_code(&e));
    }
}

async fn real_main(args: Args) -> Result<()> {
    if let Command::McpProxy {
        grant_file,
        endpoint,
    } = &args.command
    {
        return mcp_proxy::run(grant_file, endpoint).await;
    }
    let state = State::open(args.dir.clone())?;
    let home = rules::home_dir().context("HOME is not set")?;
    match args.command {
        Command::Pair { endpoint, name } => {
            let endpoint = endpoint.unwrap_or_else(|| default_endpoint(&state));
            pair::pair(&state, &endpoint, &name.unwrap_or_else(pair::default_name)).await
        }
        Command::Run {
            endpoint,
            grant_file,
            socket_url,
            machine_id,
            status_json,
            no_keep_awake,
            name,
        } => {
            let opts = RunOpts {
                endpoint,
                grant_file,
                socket_url,
                machine_id,
                status_json,
                no_keep_awake,
                name,
            };
            let result = run(state, &opts).await;
            if let (Err(e), true) = (&result, status_json) {
                println!(
                    "{}",
                    serde_json::json!({ "state": "failed", "error": format!("{e:#}") })
                );
            }
            result
        }
        Command::Status { json } => status(&state, &home, json).await,
        Command::Service {
            action: ServiceAction::Install { system },
        } => {
            if state.grant(None).is_err() {
                bail!("pair first: `context-machine pair`");
            }
            let exe = std::env::current_exe()?;
            if system {
                println!("{}", service::install_system(&exe, &home, &state.dir)?);
                return Ok(());
            }
            if service::system_installed() {
                bail!("the system service is installed and would run a second runner: run `context-machine service uninstall --system` first");
            }
            println!("{}", service::install(&exe, &home, &state.dir)?);
            Ok(())
        }
        Command::Service {
            action: ServiceAction::Uninstall { system },
        } => {
            if system {
                println!("{}", service::uninstall_system()?);
            } else {
                println!("{}", service::uninstall(&home)?);
            }
            Ok(())
        }
        Command::Update => {
            let exe = update::this_exe()?;
            match update::fetch_newer(&exe).await? {
                None => println!(
                    "context-machine {} is the newest.",
                    env!("CARGO_PKG_VERSION")
                ),
                Some(v) => {
                    println!("Updated to {v}.");
                    service::restart_if_running();
                }
            }
            Ok(())
        }
        Command::Stop => {
            println!("{}", service::stop()?);
            Ok(())
        }
        Command::Forget => {
            if service::is_installed(&home) {
                println!("{}", service::uninstall(&home)?);
            }
            if service::system_installed() {
                println!("{}", service::uninstall_system()?);
            }
            state.forget()?;
            println!("Forgot this machine's key and grant. Remove it in Context too if it is still listed.");
            Ok(())
        }
        Command::Key { json } => {
            let pk = state.public_key()?;
            if json {
                let mut facts = facts::gather().await;
                facts.repos = None;
                println!("{}", serde_json::json!({ "publicKey": pk, "facts": facts }));
            } else {
                println!("{pk}");
            }
            Ok(())
        }
        Command::Join {
            endpoint,
            name,
            daemon,
        } => {
            let endpoint = endpoint.unwrap_or_else(|| default_endpoint(&state));
            let name = name.unwrap_or_else(|| hook::device_name(&serde_json::Value::Null));
            if daemon {
                return join::daemon(state, &endpoint, &name).await;
            }
            match join::ensure(&state, &endpoint, &name).await? {
                join::Joined::Pairing { code } => println!("Approve this device from the session's Context connection: manage action pair_device, code {code}"),
                join::Joined::Paired { machine_id } => println!("Joined as device {machine_id}."),
            }
            Ok(())
        }
        Command::Hook { event, endpoint } => {
            let endpoint = endpoint.unwrap_or_else(|| default_endpoint(&state));
            if let Some(event) = hook::Event::parse(&event) {
                if let Err(e) = hook::run(&state, event, &endpoint).await {
                    eprintln!("context-machine hook: {e:#}");
                }
            }
            // A hook never fails the session.
            Ok(())
        }
        Command::Mail {
            action: MailAction::Read,
        } => {
            let mail = mailbox::take_unread(&state)?;
            if !mail.is_empty() {
                println!(
                    "{}",
                    mailbox::words(
                        &mail,
                        &state.machine().machine_id,
                        &hook::wait_command(&state)
                    )
                );
            }
            Ok(())
        }
        Command::Mail {
            action: MailAction::Wait { timeout },
        } => mail_wait(&state, timeout).await,
        Command::McpProxy { .. } => unreachable!(),
    }
}

/// Waits for this device's mail and prints it; exit 3 on a timeout. Its pid is kept so the hooks know one is waiting.
async fn mail_wait(state: &State, timeout: Option<u64>) -> Result<()> {
    let waiter = state.dir.join("mail").join("waiter.pid");
    state::make_private_dir(&state.dir.join("mail"))?;
    state::write_private(&waiter, std::process::id().to_string().as_bytes())?;
    let deadline = timeout.map(|t| tokio::time::Instant::now() + Duration::from_secs(t));
    let got = loop {
        let mail = mailbox::take_unread(state)?;
        if !mail.is_empty() {
            break Some(mail);
        }
        if deadline.is_some_and(|d| tokio::time::Instant::now() > d) {
            break None;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    };
    if std::fs::read_to_string(&waiter).ok().as_deref() == Some(&std::process::id().to_string()) {
        let _ = std::fs::remove_file(&waiter);
    }
    match got {
        Some(mail) => {
            println!(
                "{}",
                mailbox::words(
                    &mail,
                    &state.machine().machine_id,
                    &hook::wait_command(state)
                )
            );
            Ok(())
        }
        None => std::process::exit(3),
    }
}

fn default_endpoint(state: &State) -> String {
    if let Some(e) = std::env::var("CONTEXT_MACHINE_ENDPOINT")
        .ok()
        .filter(|e| !e.is_empty())
    {
        return e;
    }
    let saved = state.machine().endpoint;
    if saved.is_empty() {
        state::DEFAULT_ENDPOINT.to_string()
    } else {
        saved
    }
}

#[derive(Default)]
pub(crate) struct RunOpts {
    pub endpoint: Option<String>,
    pub grant_file: Option<PathBuf>,
    pub socket_url: Option<String>,
    pub machine_id: Option<String>,
    pub status_json: bool,
    pub no_keep_awake: bool,
    pub name: Option<String>,
}

/// The socket to dial: the flag, else the one saved at pairing, else the
/// endpoint's. Only `wss://` (or a loopback `ws://` for tests).
fn dial_url(opts: &RunOpts, saved: &state::Machine, endpoint: &str) -> Result<String> {
    let url = match opts
        .socket_url
        .clone()
        .or_else(|| Some(saved.socket_url.clone()).filter(|u| !u.is_empty()))
    {
        Some(u) => u,
        None => return conn::socket_url(endpoint),
    };
    let loopback = ["ws://127.0.0.1:", "ws://localhost:"]
        .iter()
        .any(|p| url.starts_with(p));
    if !url.starts_with("wss://") && !loopback {
        bail!("the socket address must be wss://");
    }
    Ok(url)
}

pub(crate) async fn run(state: State, opts: &RunOpts) -> Result<()> {
    let say = |line: serde_json::Value| {
        if opts.status_json {
            println!("{line}");
        }
    };
    say(serde_json::json!({ "state": "starting" }));
    let grant = state.grant(opts.grant_file.as_deref())?;
    let saved = state.machine();
    let machine_id = opts
        .machine_id
        .clone()
        .unwrap_or_else(|| saved.machine_id.clone());
    if !protocol::valid_id(&machine_id) {
        bail!("no machine id: pair first, or pass --machine-id");
    }
    let endpoint = opts
        .endpoint
        .clone()
        .unwrap_or_else(|| default_endpoint(&state));
    let dial = conn::Dial {
        socket_url: dial_url(opts, &saved, &endpoint)?,
        grant,
        machine_id,
    };
    let swept = state.sweep_secrets();
    if swept > 0 {
        eprintln!("removed {swept} credential file(s) left by runs that did not finish");
    }
    let facts = facts::gather().await;
    let name = opts
        .name
        .clone()
        .or_else(|| Some(saved.name.clone()).filter(|n| !n.is_empty()))
        .unwrap_or_else(pair::default_name);
    let (out_tx, out_rx) = tokio::sync::mpsc::channel(1000);
    let exe = std::env::current_exe()?;
    let m = machine::Machine::new(state.clone(), facts, out_tx, exe, name);

    if !opts.no_keep_awake {
        tokio::spawn(awake::keep_awake_while_plugged_in());
    }
    // A runner `install.sh` put in place keeps itself up to date (`update.rs`).
    if let Ok(me) = update::this_exe() {
        let off = std::env::var("CONTEXT_MACHINE_AUTO_UPDATE").ok();
        if update::may_update(&me, opts.grant_file.is_some(), off.as_deref()) {
            tokio::spawn(keep_updated(m.clone(), me));
        }
    }
    // Sign-ins change: look again every ten minutes.
    let refresh = m.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(600)).await;
            let f = facts::gather().await;
            refresh.inner.lock().await.facts = f;
        }
    });
    // Under `when: away`, say so when the owner steps away: the workspace
    // object tries its waiting bots again when a machine reports.
    let watch = m.clone();
    tokio::spawn(async move {
        let mut was_away: Option<bool> = None;
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            let away = watch.away_standing().await.map(|s| s.away());
            if away == Some(true) && was_away == Some(false) {
                let status = watch.status().await;
                let _ = watch.out.send(protocol::RunnerMsg::Status(status)).await;
            }
            was_away = away;
        }
    });
    // One status line per change: online, offline, paused or notReady.
    let (conn_tx, conn_rx) = tokio::sync::watch::channel("offline".to_string());
    // Stopped before `run` returns, so a closing "failed" line is always the
    // last one: left running, it could print one more "offline" after it.
    let status_task = opts
        .status_json
        .then(|| tokio::spawn(status_lines(m.clone(), conn_rx)));
    let on_state = move |s: &str| {
        let _ = conn_tx.send(s.to_string());
        eprintln!("{s}");
    };
    let ended: Result<()> = tokio::select! {
        reason = conn::run_forever(m.clone(), dial, out_rx, on_state) => {
            if reason == protocol::GoodbyeReason::Revoked {
                // The grant is dead: delete it so nothing tries it again.
                let _ = std::fs::remove_file(state.dir.join("grant"));
            }
            Err(goodbye_error(reason))
        }
        _ = shutdown() => { eprintln!("stopping"); Ok(()) }
    };
    if let Some(task) = status_task {
        task.abort();
        let _ = task.await;
    }
    ended?;
    // Running parts are killed with the process (kill_on_drop); their grant
    // files go with the guards, and the next start sweeps any left.
    Ok(())
}

/// Looks for a newer runner now and then; once one is in place and nothing is under way, restarts into it.
async fn keep_updated(m: machine::Machine, exe: PathBuf) {
    tokio::time::sleep(update::FIRST_LOOK).await;
    loop {
        match update::fetch_newer(&exe).await {
            Ok(Some(v)) => {
                eprintln!("updated to {v}; restarting once nothing is running");
                while !m.idle().await {
                    tokio::time::sleep(Duration::from_secs(30)).await;
                }
                if let Err(e) = update::restart(&exe) {
                    eprintln!("update: {e:#}");
                }
            }
            Ok(None) => {}
            Err(e) => eprintln!("update check: {e:#}"),
        }
        tokio::time::sleep(update::EVERY).await;
    }
}

async fn status_lines(m: machine::Machine, mut conn: tokio::sync::watch::Receiver<String>) {
    let mut last = String::new();
    loop {
        let st = m.status().await;
        let (slots, most, recommended) = {
            let i = m.inner.lock().await;
            (i.rules.limits.slots, i.slots.most, i.slots.recommended)
        };
        let online = conn.borrow().clone();
        let state = match (online.as_str(), st.not_ready) {
            ("online", Some(protocol::NotReady::Paused)) => "paused",
            ("online", Some(_)) => "notReady",
            (s, _) => {
                if s == "online" {
                    "online"
                } else {
                    "offline"
                }
            }
        };
        let line = serde_json::json!({
            "state": state, "notReady": st.not_ready, "busy": st.busy, "slots": slots,
            "recommended": recommended, "most": most, "pausedUntil": st.paused_until, "freeMemoryMb": st.free_memory_mb,
        });
        let key =
            serde_json::json!([state, st.not_ready, st.busy, slots, st.paused_until]).to_string();
        if key != last {
            println!("{line}");
            last = key;
        }
        tokio::select! {
            _ = conn.changed() => {}
            _ = tokio::time::sleep(Duration::from_secs(5)) => {}
        }
    }
}

async fn shutdown() {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("signal handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;
}

async fn status(state: &State, home: &std::path::Path, json: bool) -> Result<()> {
    let facts = facts::gather().await;
    let advice = slots::advise(facts.memory_mb, facts.cores);
    let rules = rules::effective(&state.rules(), &state.local(), advice.most);
    let offset = limits::utc_offset_minutes(rules.limits.time_zone.as_deref());
    let ledger = state.ledger();
    let day = ledger.day_of(machine::now_ms(), offset);
    let m = state.machine();
    let paired = state.grant(None).is_ok();
    let today = ledger.day(day).total_ms() / 60_000;
    let week = ledger.week_ms(day) / 60_000;
    let (day_limit, week_limit) = (rules.limits.day_ms / 60_000, rules.limits.week_ms / 60_000);
    let when = rules.when();
    // Read only under `away`: nothing else looks at it.
    let standing = if when == protocol::When::Away {
        Some(idle::standing(&idle::presence().await))
    } else {
        None
    };
    let service = if service::system_installed() {
        Some("system")
    } else if service::is_installed(home) {
        Some("user")
    } else {
        None
    };
    if json {
        println!(
            "{}",
            serde_json::json!({
                "paired": paired, "machineId": m.machine_id, "name": m.name, "endpoint": m.endpoint, "service": service::is_installed(home),
                "facts": facts, "slots": rules.limits.slots, "recommended": advice.recommended, "most": advice.most,
                "usedTodayMinutes": today, "dayMinutes": day_limit, "usedWeekMinutes": week, "weekMinutes": week_limit,
                "folders": rules.folders, "serviceKind": service,
                "when": when.name(), "away": standing.map(|s| s.away()), "awayWhy": standing.map(|s| s.word()),
            })
        );
        return Ok(());
    }
    println!(
        "{}",
        if paired {
            format!("Paired as {} with {}", m.name, m.endpoint)
        } else {
            "Not paired. Run `context-machine pair`.".into()
        }
    );
    println!(
        "Service: {}",
        match service {
            Some("system") => "installed (system unit, starts at boot)",
            Some(_) => "installed",
            None => "not installed",
        }
    );
    for line in when_lines(when, standing) {
        println!("{line}");
    }
    let tool = |name: &str| match facts.tools.iter().find(|t| t.name == name) {
        Some(t) if t.signed_in => "signed in",
        Some(t) if t.installed => "installed, not signed in",
        _ => "not installed",
    };
    println!("Claude Code: {}. Codex: {}.", tool("claude"), tool("codex"));
    if !facts::ready(&facts, protocol::Tool::Claude) && !facts::ready(&facts, protocol::Tool::Codex)
    {
        println!("Not ready: sign in to Claude Code or Codex on this machine.");
    }
    println!(
        "Slots: {} (recommended {}, most {})",
        rules.limits.slots, advice.recommended, advice.most
    );
    println!(
        "Used today: {} of {}. This week: {} of {}.",
        hm(today),
        hm(day_limit),
        hm(week),
        hm(week_limit)
    );
    if rules.folders.is_empty() {
        match crate::rules::work_dir() {
            Some(work) => println!(
                "Folder: none chosen, so jobs run in {} (add your own on this machine's page in Context).",
                work.display()
            ),
            None => println!("No folders allowed yet: set them on this machine's page in Context."),
        }
    } else {
        for f in &rules.folders {
            println!("Folder: {f}");
        }
    }
    Ok(())
}

/// What `status` says about the `when` rule in effect, local narrowing
/// included, and under `away` whether the computer counts as away now and why.
fn when_lines(when: protocol::When, standing: Option<idle::Standing>) -> Vec<String> {
    let mut lines = vec![match when {
        protocol::When::Never => "When: never. Nothing starts on this computer, your own asks included.".to_string(),
        protocol::When::Away => {
            "When: away. Bots and other people's work start only while you are away; your own asks start any time."
                .to_string()
        }
        protocol::When::Always => "When: always. Bots and other people's work may start any time.".to_string(),
    }];
    if let (protocol::When::Away, Some(s)) = (when, standing) {
        lines.push(format!("Right now: {}.", s.sentence()));
    }
    lines
}

fn hm(minutes: u64) -> String {
    format!("{}h {:02}m", minutes / 60, minutes % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The Mac app clears its stored grant only on exit code 3
    /// (`EXIT_GRANT_REFUSED` in `machineRunner.ts`). `run` used to exit 1 for
    /// every error, so a disconnected Mac kept trying a dead grant.
    #[test]
    fn a_revoked_grant_exits_3_and_nothing_else_does() {
        use protocol::GoodbyeReason::*;
        assert_eq!(exit_code(&goodbye_error(Revoked)), 3);
        for reason in [Replaced, BadSignature, Protocol] {
            assert_eq!(exit_code(&goodbye_error(reason)), 1, "{reason:?}");
        }
        assert_eq!(exit_code(&anyhow::anyhow!("pair first")), 1);
        // Context added on the way up does not hide it.
        let wrapped = goodbye_error(Revoked).context("run");
        assert_eq!(exit_code(&wrapped), 3);
        assert!(format!("{:#}", goodbye_error(Revoked)).contains("context-machine pair"));
    }

    #[test]
    fn status_says_the_when_rule_and_why_it_counts_as_away_or_not() {
        use idle::Standing;
        use protocol::When;
        assert_eq!(when_lines(When::Always, None).len(), 1);
        assert!(when_lines(When::Always, None)[0].starts_with("When: always."));
        assert!(when_lines(When::Never, None)[0].starts_with("When: never."));
        let lines = when_lines(When::Away, Some(Standing::Idle(420)));
        assert!(lines[0].starts_with("When: away."));
        assert_eq!(lines[1], "Right now: away: no input for 420 seconds.");
        let cases = [
            (Standing::NoScreen, "away: no screen session"),
            (Standing::InUse(12), "in use: last input 12 seconds ago"),
            (Standing::OnBattery, "on battery"),
            (
                Standing::Unknown,
                "in use: there is a screen session and no way to read",
            ),
        ];
        for (standing, words) in cases {
            let lines = when_lines(When::Away, Some(standing));
            assert!(lines[1].contains(words), "{lines:?}");
        }
    }
}
