//! `run`: connected, taking jobs until told to stop. The whole runner in one process, or either half of the system
//! service (`guard.rs`): the worker with its runs, or the keeper with the key and the connection.

use crate::ending::{app_gone, watch_stdin};
use crate::state::{self, State};
use crate::{
    awake, boxes, conn, default_endpoint, facts, goodbye_error, guard, host, keeper, logins,
    machine, pair, protocol, update,
};
use anyhow::{bail, Result};
use std::path::PathBuf;
use std::time::Duration;

#[derive(Default)]
pub(crate) struct RunOpts {
    pub endpoint: Option<String>,
    pub grant_file: Option<PathBuf>,
    pub socket_url: Option<String>,
    pub machine_id: Option<String>,
    pub status_json: bool,
    pub no_keep_awake: bool,
    pub stop_with_stdin: bool,
    pub name: Option<String>,
    /// The other half of the system service, which has the key and the connection.
    pub keeper: Option<keeper::Pair>,
    /// Everything runs in boxes: this computer is a server (`boxes.rs`).
    pub boxes: bool,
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

/// Where and as whom to dial: from the flags, else what pairing saved.
fn dial(state: &State, opts: &RunOpts) -> Result<conn::Dial> {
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
        .unwrap_or_else(|| default_endpoint(state));
    Ok(conn::Dial {
        socket_url: dial_url(opts, &saved, &endpoint)?,
        grant,
        machine_id,
    })
}

/// What this computer is called in the app.
fn name_of(state: &State, given: Option<String>) -> String {
    given
        .or_else(|| Some(state.machine().name).filter(|n| !n.is_empty()))
        .unwrap_or_else(pair::default_name)
}

/// The keeper: this computer's key and its connection, and nothing that a run could ask of it.
pub(crate) async fn keep(state: &State, server: bool) -> Result<()> {
    let worker = keeper::Pair::inherited()?;
    let dial = dial(state, &RunOpts::default())?;
    let endpoint = default_endpoint(state);
    let runs = keeper::Runs::new(state, &dial, &endpoint, server)?;
    let host = host::Host::open(state, &endpoint, &name_of(state, None)).await;
    let reason = tokio::select! {
        ended = keeper::keep(state, dial, worker, runs, host) => ended?,
        _ = shutdown() => return Ok(()),
    };
    if reason == protocol::GoodbyeReason::Revoked {
        let _ = std::fs::remove_file(state.dir.join("grant"));
    }
    Err(goodbye_error(reason))
}

/// Whether this computer's key is out of a run's reach (`Machine::key_apart`).
fn key_apart(by_keeper: bool) -> bool {
    // The tests' runner is one process in one account. No release is built with this.
    if cfg!(debug_assertions) && std::env::var_os("CONTEXT_MACHINE_TEST_KEY_APART").is_some() {
        return true;
    }
    by_keeper && std::env::var_os(guard::REACHES_ROOT).is_none()
}

/// This computer's facts. On a server the two tools are in the boxes' image, and nobody is signed in to them.
async fn gather(boxes: bool) -> protocol::MachineFacts {
    let mut facts = facts::gather().await;
    if boxes {
        for tool in facts.tools.iter_mut() {
            if tool.name == "claude" || tool.name == "codex" {
                (tool.installed, tool.signed_in) = (true, false);
            }
        }
        (facts.sign_in, facts.install) = (None, None);
    }
    facts
}

pub(crate) async fn run(state: State, mut opts: RunOpts) -> Result<()> {
    let app = opts.stop_with_stdin.then(watch_stdin);
    let say = |line: serde_json::Value| {
        if opts.status_json {
            println!("{line}");
        }
    };
    say(serde_json::json!({ "state": "starting" }));
    let keeper = opts.keeper.take();
    let dial = match keeper {
        Some(_) => None,
        None => Some(dial(&state, &opts)?),
    };
    let apart = key_apart(keeper.is_some());
    if let (Some(pair), true) = (&keeper, apart) {
        logins::ask(pair.asker());
    }
    let swept = state.sweep_secrets();
    if swept > 0 {
        eprintln!("removed {swept} credential file(s) left by runs that did not finish");
    }
    if opts.boxes {
        // Offline until boxes work: a server that can't make one takes nothing, and nothing runs outside one.
        boxes::ready(&state).await;
    }
    let facts = gather(opts.boxes).await;
    let name = name_of(&state, opts.name.clone());
    let (out_tx, out_rx) = tokio::sync::mpsc::channel(1000);
    let exe = std::env::current_exe()?;
    let mut m = machine::Machine::new(state.clone(), facts, out_tx, exe, name);
    m.by_keeper = keeper.is_some();
    m.key_apart = apart;
    // The desktop app keeps its owner's workspaces itself, and starts this runner only for Tex.
    if keeper.is_none() && !opts.stop_with_stdin {
        let endpoint = opts
            .endpoint
            .clone()
            .unwrap_or_else(|| default_endpoint(&state));
        m.host = host::Host::open(&state, &endpoint, &m.name).await;
    }
    if opts.boxes {
        m.room = Some(boxes::room::Room::of(facts::memory().total_mb));
        tokio::spawn(boxes::look_after(state.clone()));
    }

    if !opts.no_keep_awake {
        tokio::spawn(awake::keep_awake_while_plugged_in());
    }
    // A runner `install.sh` put in place keeps itself up to date (`update.rs`); the system service's is `guard`'s to.
    if m.by_keeper {
        tokio::spawn(guard::worker_moves_on(m.clone()));
    } else if let Ok(me) = update::this_exe() {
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
            let f = gather(refresh.room.is_some()).await;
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
    let connected = async {
        match (keeper, dial) {
            (Some(pair), _) => keeper::work(m.clone(), pair, out_rx, on_state).await,
            (None, Some(dial)) => Ok(conn::run_forever(m.clone(), dial, out_rx, on_state).await),
            (None, None) => unreachable!("one of the two is always there"),
        }
    };
    let ended: Result<()> = tokio::select! {
        reason = connected => match reason {
            Err(e) => Err(e),
            Ok(reason) => {
                if reason == protocol::GoodbyeReason::Revoked {
                    // The grant is dead: delete it so nothing tries it again.
                    let _ = std::fs::remove_file(state.dir.join("grant"));
                    if opts.boxes {
                        boxes::end_all().await;
                    }
                    logins::sessions::forget(&state.dir);
                }
                Err(goodbye_error(reason))
            }
        },
        _ = shutdown() => { eprintln!("stopping"); Ok(()) }
        _ = app_gone(app) => Ok(()),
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
