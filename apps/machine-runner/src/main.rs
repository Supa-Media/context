//! `context-machine`: lets Tex run jobs on this computer with the person's own
//! Claude Code and Codex, inside the folders and limits they set.

mod account;
mod awake;
mod boxes;
mod busy;
mod claude;
mod cli;
mod codex;
mod confine;
mod conn;
mod drive;
mod facts;
mod failures;
mod forwarder;
mod guard;
mod hook;
mod idle;
mod install;
mod join;
mod keeper;
mod limits;
mod logins;
mod machine;
mod mailbox;
mod mcp_proxy;
mod pair;
mod protocol;
mod rules;
mod run;
mod serve;
mod service;
mod sign_in;
mod slots;
mod state;
mod status_cmd;
mod update;
mod workdir;

use anyhow::{bail, Context, Result};
use clap::{Parser, Subcommand};
use serve::{keep, run, RunOpts};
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
    /// The account to move into from root, before anything else (the system service's own use).
    #[arg(long = "as", global = true, hide = true)]
    account: Option<String>,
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
        #[arg(long, hide = true)]
        for_service: bool,
    },
    /// The system service itself, as root: starts the keeper and the worker (`guard.rs`).
    #[command(hide = true)]
    Guard {
        /// Whose account the runs work in.
        #[arg(long = "for")]
        person: String,
        /// This computer is a server for bots.
        #[arg(long)]
        server: bool,
    },
    /// The part with this computer's key and connection (`keeper.rs`).
    #[command(hide = true)]
    Keep {
        #[arg(long)]
        server: bool,
    },
    /// The part that starts runs, in the person's account.
    #[command(hide = true)]
    Work {
        #[arg(long)]
        server: bool,
    },
    /// A box's first program (`boxes/door.rs`): its way out, then the run's tool.
    #[command(hide = true)]
    BoxDoor {
        #[arg(long)]
        port: u16,
        #[arg(long)]
        socket: PathBuf,
        #[arg(last = true)]
        tool: Vec<String>,
    },
    /// Give up the per-user pairing and service, once the system service has taken over.
    #[command(hide = true)]
    Retire,
    /// Delete the conversations kept for bots in the person's account, once the system service is unpaired.
    #[command(hide = true)]
    ForgetSessions {
        /// On a server for bots, whose boxes end first.
        #[arg(long)]
        server: bool,
    },
    /// Give this computer's grant back and delete its key.
    #[command(hide = true)]
    Leave,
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
        /// Run everything in boxes, as a server does (`boxes.rs`).
        #[arg(long)]
        boxes: bool,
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
        /// The system service: starts at boot, keeps this computer's key where no run can read it, and is what lets
        /// bots run here. Pairs the computer too. Needs `sudo`.
        #[arg(long)]
        system: bool,
        /// With --system: whose account the work runs in (default: whoever ran `sudo`).
        #[arg(long = "for", requires = "system")]
        person: Option<String>,
        #[arg(long, requires = "system")]
        endpoint: Option<String>,
        /// With --system: what Tex calls this computer.
        #[arg(long, requires = "system")]
        name: Option<String>,
        /// With --system, on Linux: this computer is a server for its owner's bots, not somebody's own. Every run is in
        /// a box of its own (`boxes.rs`), and reaches no private address.
        #[arg(long, requires = "system")]
        server: bool,
    },
    Uninstall {
        /// Remove the system service instead of the per-user service.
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

fn main() {
    let args = Args::parse();
    // Before any thread, file or connection of this process's own.
    if let Err(e) = settle_in(&args) {
        eprintln!("context-machine: {e:#}");
        std::process::exit(1);
    }
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("start the runtime")
        .block_on(run_main(args))
}

/// How the worker runs: on a server, with everything in boxes.
fn worker(server: bool) -> RunOpts {
    RunOpts {
        boxes: server,
        ..Default::default()
    }
}

/// What a server's worker starts is a box, never a run beside it, so it keeps what podman needs
/// (`account::become_account`), and so does what ends those boxes. Nothing else does.
fn starts_only_boxes(command: &Command) -> bool {
    matches!(
        command,
        Command::Work { server: true } | Command::ForgetSessions { server: true }
    )
}

/// Leaves root when told to, and keeps the two halves of the system service closed to other programs.
fn settle_in(args: &Args) -> Result<()> {
    if let Some(name) = &args.account {
        guard::leave_root(name, starts_only_boxes(&args.command))?;
    }
    match args.command {
        Command::Keep { .. } => account::seal_process(),
        Command::Work { .. } => {
            std::env::set_var("PATH", guard::person_path());
            account::seal_process();
        }
        // As root, no program is looked up in a folder of the person's (a Mac's `sudo` keeps their PATH).
        Command::Guard { .. }
        | Command::Update
        | Command::Service {
            action:
                ServiceAction::Install { system: true, .. } | ServiceAction::Uninstall { system: true },
        } if account::uid() == 0 => std::env::set_var("PATH", account::ROOT_PATH),
        Command::Forget if account::uid() == 0 && guard::here() => {
            std::env::set_var("PATH", account::ROOT_PATH)
        }
        _ => {}
    }
    Ok(())
}

async fn run_main(args: Args) {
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
    // As root, and with no folder of its own.
    if let Command::Guard { person, server } = &args.command {
        return guard::guard(person, *server).await;
    }
    if let Command::BoxDoor { port, socket, tool } = args.command {
        std::process::exit(boxes::door::inside(port, socket, &tool).await?);
    }
    if let Command::Service {
        action:
            ServiceAction::Install {
                system: true,
                person,
                endpoint,
                name,
                server,
            },
    } = &args.command
    {
        return guard::install(
            person.as_deref(),
            endpoint.as_deref(),
            name.as_deref(),
            *server,
        )
        .await;
    }
    if let Command::Service {
        action: ServiceAction::Uninstall { system: true },
    } = &args.command
    {
        return guard::uninstall(false).await;
    }
    if matches!(args.command, Command::Forget) && guard::here() {
        guard::uninstall(true).await?;
        println!("Forgot this computer's key and grant.");
        return Ok(());
    }
    // It may be root, for the system service, and needs no folder of the runner's.
    if matches!(args.command, Command::Update) {
        return update_now().await;
    }
    let state = State::open(args.dir.clone())?;
    let home = rules::home_dir().context("HOME is not set")?;
    match args.command {
        Command::Pair {
            endpoint,
            name,
            for_service,
        } => {
            let endpoint = endpoint.unwrap_or_else(|| default_endpoint(&state));
            let name = name.unwrap_or_else(pair::default_name);
            pair::pair(&state, &endpoint, &name, for_service).await
        }
        Command::Keep { server } => keep(&state, server).await,
        Command::Work { server } => {
            let opts = RunOpts {
                keeper: Some(keeper::Pair::inherited()?),
                ..worker(server)
            };
            run(state, opts).await
        }
        Command::Retire => guard::retire(&state, &home).await,
        Command::ForgetSessions { server } => {
            if server {
                boxes::end_all().await;
            }
            logins::sessions::forget(&state.dir);
            Ok(())
        }
        Command::Leave => {
            let given = join::give_back(&state, &default_endpoint(&state), 3).await?;
            state.forget()?;
            if !given {
                bail!("Context did not confirm that this computer's pairing ended");
            }
            Ok(())
        }
        Command::Run {
            endpoint,
            grant_file,
            socket_url,
            machine_id,
            status_json,
            no_keep_awake,
            name,
            boxes,
        } => {
            let opts = RunOpts {
                endpoint,
                grant_file,
                socket_url,
                machine_id,
                status_json,
                no_keep_awake,
                name,
                boxes,
                keeper: None,
            };
            let result = run(state, opts).await;
            if let (Err(e), true) = (&result, status_json) {
                println!(
                    "{}",
                    serde_json::json!({ "state": "failed", "error": format!("{e:#}") })
                );
            }
            result
        }
        Command::Status { json } => status_cmd::status(&state, &home, json).await,
        Command::Service {
            action: ServiceAction::Install { .. },
        } => {
            if state.grant(None).is_err() {
                bail!("pair first: `context-machine pair`");
            }
            let exe = std::env::current_exe()?;
            if service::system_installed() {
                bail!("the system service is installed and would run a second runner: run `context-machine service uninstall --system` first");
            }
            println!("{}", service::install(&exe, &home, &state.dir)?);
            Ok(())
        }
        Command::Service {
            action: ServiceAction::Uninstall { .. },
        } => {
            println!("{}", service::uninstall(&home)?);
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
        Command::McpProxy { .. }
        | Command::Guard { .. }
        | Command::BoxDoor { .. }
        | Command::Update => unreachable!(),
    }
}

async fn update_now() -> Result<()> {
    let exe = if service::system_installed() {
        if account::uid() != 0 {
            bail!("the system service updates itself; to do it now, run this with sudo");
        }
        guard::places().exe
    } else {
        update::this_exe()?
    };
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

    // Threat: "a part of the service that needn't gain rights keeps the way to them".
    #[test]
    fn only_a_servers_worker_may_still_gain_rights() {
        let of = |words: &str| {
            let words = format!("context-machine --as somebody {words}");
            starts_only_boxes(&Args::try_parse_from(words.split(' ')).unwrap().command)
        };
        assert!(of("work --server"));
        assert!(of("forget-sessions --server"));
        assert!(worker(true).boxes && !worker(false).boxes);
        for other in [
            "work",
            "keep",
            "keep --server",
            "guard --for sam --server",
            "run --boxes",
            "key",
        ] {
            assert!(!of(other), "{other}");
        }
    }

    #[test]
    fn status_says_the_when_rule_and_why_it_counts_as_away_or_not() {
        use idle::Standing;
        use protocol::When;
        assert_eq!(status_cmd::when_lines(When::Always, None).len(), 1);
        assert!(status_cmd::when_lines(When::Always, None)[0].starts_with("When: always."));
        assert!(status_cmd::when_lines(When::Never, None)[0].starts_with("When: never."));
        let lines = status_cmd::when_lines(When::Away, Some(Standing::Idle(420)));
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
            let lines = status_cmd::when_lines(When::Away, Some(standing));
            assert!(lines[1].contains(words), "{lines:?}");
        }
    }
}
