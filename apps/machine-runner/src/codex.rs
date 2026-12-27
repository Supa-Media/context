//! Driving the person's own `codex`.
//!
//! Spike, 2026-11-04, codex-cli 0.166.0 (docs/spikes.md):
//!
//! - `codex exec --json` prints one JSON event per line: `thread.started`
//!   (the id to resume), `turn.started`, `item.*`, then `turn.completed` with
//!   usage or `turn.failed`. `error` lines are also retry notices, so they are
//!   not failures; a turn failed when it says so, or the stream ends without
//!   `turn.completed`.
//! - stdin is read once before the turn, so a message cannot reach a running
//!   turn. A note or an ask waits for the turn to end and goes in as the next
//!   `codex exec resume <id>`; an interrupt is SIGINT, then the same resume.
//! - `exec --json` reports no plan limits; a turn that fails on a usage limit
//!   pauses the machine for Codex until the time it names, or an hour.
//! - `usage` may be the thread's running total; the runner reports the
//!   difference from the last turn it saw.
//! - MCP servers come from `-c mcp_servers.<name>...`. A header there would put
//!   the grant in argv, so Context is mounted as a stdio server that is this
//!   binary itself (`context-machine mcp-proxy --grant-file <0600 path>`).

use crate::cli::{CliEvent, StepLine};
use serde_json::Value;
use std::path::{Path, PathBuf};

/// Programs a Codex shell may find whatever `allowedCommands` says: the shell itself, and `env`, which a script's
/// `#!/usr/bin/env` line needs. None of them starts a program that is not on the list.
const SHELL_PLUMBING: &[&str] = &["sh", "bash", "env"];

/// Codex has no per-command allowlist, so an `edits` run's shell is given a `PATH` of links to the programs its owner
/// allows, and to nothing else: a bare name off the list is "not found". This is a wall against names, not a sandbox:
/// an absolute path still runs (the workspace sandbox is what limits writes).
///
/// Builds `dir` once: a folder that is already there is kept as it is. Each link is made only for a program found on
/// `search`. The folder is built beside `dir` and renamed into place, so a run never sees a half-made one.
#[cfg(unix)]
pub fn command_shim(
    dir: &Path,
    allowed: &[String],
    search: &[PathBuf],
) -> std::io::Result<PathBuf> {
    use std::os::unix::fs::{symlink, PermissionsExt};
    if dir.is_dir() {
        return Ok(dir.to_path_buf());
    }
    let parent = dir.parent().unwrap_or(Path::new("."));
    let tmp = parent.join(format!(
        ".{}.tmp-{}",
        dir.file_name().unwrap_or_default().to_string_lossy(),
        uuid::Uuid::new_v4().simple()
    ));
    std::fs::create_dir_all(&tmp)?;
    let found = |name: &str| {
        search.iter().map(|d| d.join(name)).find(|p| {
            std::fs::metadata(p).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })
    };
    let names = allowed
        .iter()
        .map(String::as_str)
        .chain(SHELL_PLUMBING.iter().copied());
    for name in names {
        if !crate::rules::is_program_name(name) {
            continue;
        }
        if let Some(target) = found(name) {
            let link = tmp.join(name);
            if !link.exists() {
                symlink(&target, &link)?;
            }
        }
    }
    match std::fs::rename(&tmp, dir) {
        Ok(()) => Ok(dir.to_path_buf()),
        // Another run made it first: theirs is the same list.
        Err(_) if dir.is_dir() => {
            let _ = std::fs::remove_dir_all(&tmp);
            Ok(dir.to_path_buf())
        }
        Err(e) => {
            let _ = std::fs::remove_dir_all(&tmp);
            Err(e)
        }
    }
}

#[cfg(not(unix))]
pub fn command_shim(_: &Path, _: &[String], _: &[PathBuf]) -> std::io::Result<PathBuf> {
    Err(std::io::Error::new(
        std::io::ErrorKind::Unsupported,
        "edits runs need unix links",
    ))
}

/// The environment of an `edits` Codex run: its own, with `PATH` set to the shim alone.
pub fn env_with_path(shim: &Path) -> Vec<(String, String)> {
    let mut env: Vec<(String, String)> = std::env::vars().filter(|(k, _)| k != "PATH").collect();
    env.push(("PATH".into(), shim.display().to_string()));
    env
}

pub struct CodexPlan<'a> {
    pub workdir: &'a Path,
    pub resume_thread: Option<&'a str>,
    pub runner_exe: &'a Path,
    pub grant_file: &'a Path,
    pub endpoint: &'a str,
    pub network: bool,
    pub read_only: bool,
    pub prompt: &'a str,
    /// The prompt is written to stdin instead: a chat's words are private and can be longer than an argument may be.
    pub prompt_on_stdin: bool,
    /// The model, from the run's settings; Codex's own default when none.
    pub model: Option<&'a str>,
    /// The run is on its environment's login (`logins.rs`), so the person's own `config.toml` is left out.
    pub brought: bool,
    /// The run is in a box (`boxes.rs`), which is the wall. Codex's own needs rights no box is given.
    pub boxed: bool,
}

/// The names, never the values, of what a box's own way out is told by (`logins.rs`).
const WAY_OUT: &[&str] = &["HTTPS_PROXY", "NO_PROXY", "SSL_CERT_FILE"];

/// Codex's complaint that the thread it was asked to resume is not on this computer. It is a plain line on stderr;
/// every line that carries somebody's words is JSON.
pub fn thread_gone(line: &str) -> bool {
    !line.starts_with('{') && line.contains("no rollout found for thread id")
}

/// The argv after `codex`. The prompt is the last argument, or `-` when it is
/// written to stdin.
pub fn args(p: &CodexPlan) -> Vec<String> {
    let mut a: Vec<String> = vec!["exec".into()];
    if let Some(id) = p.resume_thread {
        a.extend(["resume".into(), id.into()]);
    }
    a.extend(["--json".into(), "--skip-git-repo-check".into()]);
    if p.brought {
        a.push(crate::logins::CODEXS_ARG.into());
        a.extend(crate::logins::CODEXS_OFF.iter().map(|w| w.to_string()));
    }
    if let Some(model) = p.model {
        a.extend(["--model".into(), model.into()]);
    }
    if p.resume_thread.is_none() {
        a.extend(["--cd".into(), p.workdir.display().to_string()]);
    }
    // Codex's own sandbox always: read-only for a read run, else the run's
    // folder, with the network only when the run may use it.
    let sandbox = if p.boxed {
        "danger-full-access"
    } else if p.read_only {
        "read-only"
    } else {
        "workspace-write"
    };
    // `exec resume` has no `--sandbox` flag (codex-cli 0.180 refuses it), so a resumed turn names it as a setting.
    if p.resume_thread.is_some() {
        a.extend(["-c".into(), format!("sandbox_mode=\"{sandbox}\"")]);
    } else {
        a.extend(["--sandbox".into(), sandbox.into()]);
    }
    a.extend([
        "-c".into(),
        format!("sandbox_workspace_write.network_access={}", p.network),
    ]);
    let exe = toml_string(&p.runner_exe.display().to_string());
    let grant = toml_string(&p.grant_file.display().to_string());
    let endpoint = toml_string(p.endpoint);
    a.extend([
        "-c".into(),
        format!("mcp_servers.context.command={exe}"),
        "-c".into(),
        format!("mcp_servers.context.args=[\"mcp-proxy\", \"--grant-file\", {grant}, \"--endpoint\", {endpoint}]"),
        // Nobody is there to say yes to a call, and `codex exec` cancels one that may write (seen on 0.180). What the
        // run may do in Context is its grant's to say.
        "-c".into(),
        "mcp_servers.context.default_tools_approval_mode=\"approve\"".into(),
    ]);
    if p.boxed {
        // Codex starts such a server with a few settings of its own choosing. In a box the way out is one it must be told.
        a.extend([
            "-c".into(),
            format!(
                "mcp_servers.context.env_vars={}",
                serde_json::json!(WAY_OUT)
            ),
        ]);
    }
    a.push(if p.prompt_on_stdin {
        "-".into()
    } else {
        p.prompt.into()
    });
    a
}

fn toml_string(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into())
}

/// Reads one stdout line.
pub fn parse(line: &str) -> Vec<CliEvent> {
    let Ok(v) = serde_json::from_str::<Value>(line) else {
        return vec![];
    };
    let s = |v: &Value, k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    match v.get("type").and_then(|t| t.as_str()) {
        Some("thread.started") => vec![CliEvent::Session(s(&v, "thread_id"))],
        Some("item.started") | Some("item.completed") => {
            let Some(item) = v.get("item") else {
                return vec![];
            };
            let completed = v["type"] == "item.completed";
            let id = s(item, "id");
            let failed = matches!(s(item, "status").as_str(), "failed" | "declined");
            match item.get("type").and_then(|t| t.as_str()) {
                Some("agent_message") if completed => vec![CliEvent::Text(s(item, "text"))],
                Some("reasoning") if completed && !s(item, "text").trim().is_empty() => {
                    vec![CliEvent::Thinking(s(item, "text"))]
                }
                Some("command_execution") if !completed => {
                    let command = s(item, "command");
                    let step = StepLine::new("shell", "run", crate::cli::program_of(&command));
                    vec![CliEvent::Step(step.called(&id))]
                }
                Some("command_execution" | "mcp_tool_call") if failed => {
                    vec![CliEvent::CallFailed(id)]
                }
                Some("file_change") if completed => item
                    .get("changes")
                    .and_then(|c| c.as_array())
                    .into_iter()
                    .flatten()
                    .flat_map(|c| {
                        let step = StepLine::new("files", &s(c, "kind"), &s(c, "path"));
                        let over = failed.then(|| CliEvent::CallFailed(id.clone()));
                        std::iter::once(CliEvent::Step(step.called(&id))).chain(over)
                    })
                    .collect(),
                Some("mcp_tool_call") if !completed => {
                    let target = item
                        .get("arguments")
                        .and_then(|a| {
                            ["path", "id", "query"]
                                .iter()
                                .find_map(|k| a.get(*k).and_then(|x| x.as_str()))
                        })
                        .unwrap_or("")
                        .to_string();
                    let step = StepLine::new(&s(item, "server"), &s(item, "tool"), &target);
                    vec![CliEvent::Step(step.called(&id))]
                }
                Some("web_search") if !completed => {
                    vec![CliEvent::Step(StepLine::new("web", "search", ""))]
                }
                _ => vec![],
            }
        }
        Some("turn.completed") => {
            let u = v.get("usage").cloned().unwrap_or(Value::Null);
            let n = |k: &str| u.get(k).and_then(|x| x.as_u64()).unwrap_or(0);
            vec![
                CliEvent::Usage {
                    input: n("input_tokens"),
                    output: n("output_tokens") + n("reasoning_output_tokens"),
                    cache_read: n("cached_input_tokens"),
                    cache_write: n("cache_write_input_tokens"),
                    model: None,
                },
                CliEvent::TurnDone {
                    ok: true,
                    text: String::new(),
                    error: None,
                },
            ]
        }
        Some("turn.failed") => {
            let msg = v
                .pointer("/error/message")
                .and_then(|m| m.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let code = if msg.contains("usage limit")
                || msg.contains("rate limit")
                || msg.contains("quota")
            {
                "planLimit"
            } else if msg.contains("auth") || msg.contains("log in") || msg.contains("login") {
                "notSignedIn"
            } else {
                "failed"
            };
            vec![CliEvent::TurnDone {
                ok: false,
                text: String::new(),
                error: Some(code.into()),
            }]
        }
        _ => vec![],
    }
}

/// Codex's usage may be the thread's running total: report what this turn
/// added. A total that went down is a new thread, so it is taken whole.
pub fn usage_delta(prev: (u64, u64), now: (u64, u64)) -> (u64, u64) {
    if now.0 >= prev.0 && now.1 >= prev.1 {
        (now.0 - prev.0, now.1 - prev.1)
    } else {
        now
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    // Threat: a Codex edits run starts a program its owner did not allow, by its bare name.
    #[cfg(unix)]
    #[test]
    fn an_edits_run_finds_only_its_allowed_programs_by_name() {
        let d = tempfile::tempdir().unwrap();
        let search: Vec<PathBuf> =
            std::env::split_paths(&std::env::var_os("PATH").unwrap()).collect();
        let shim = command_shim(
            &d.path().join("shim"),
            &["cat".into(), "../evil".into()],
            &search,
        )
        .unwrap();
        // Built once: the same folder comes back, and a second call does not change it.
        assert_eq!(command_shim(&shim, &["cat".into()], &search).unwrap(), shim);
        assert!(shim.join("cat").exists());
        assert!(shim.join("sh").exists(), "the shell itself is always found");
        assert!(
            !shim.join("wc").exists(),
            "a program off the list is not linked"
        );
        assert!(!shim.join("../evil").exists() && !shim.join("evil").exists());
        let run = |script: &str| {
            std::process::Command::new("/bin/sh")
                .args(["-c", script])
                .env_clear()
                .env("PATH", &shim)
                .output()
                .unwrap()
        };
        assert!(
            run("cat /dev/null").status.success(),
            "an allowed program runs"
        );
        let refused = run("wc -l /dev/null");
        assert_eq!(
            refused.status.code(),
            Some(127),
            "a program off the list is not found: {refused:?}"
        );
        assert!(env_with_path(&shim).contains(&("PATH".into(), shim.display().to_string())));
    }

    #[test]
    fn reads_the_thread_and_a_turn() {
        assert_eq!(
            parse(r#"{"type":"thread.started","thread_id":"01a1"}"#),
            vec![CliEvent::Session("01a1".into())]
        );
        let ev = parse(
            r#"{"type":"item.started","item":{"id":"item_3","type":"command_execution","command":"TOKEN=x cargo test","aggregated_output":"","exit_code":null,"status":"in_progress"}}"#,
        );
        assert_eq!(
            ev,
            vec![CliEvent::Step(
                StepLine::new("shell", "run", "cargo").called("item_3")
            )]
        );
        let ev = parse(
            r#"{"type":"item.completed","item":{"id":"item_4","type":"file_change","changes":[{"path":"src/a.rs","kind":"update"}],"status":"completed"}}"#,
        );
        assert_eq!(
            ev,
            vec![CliEvent::Step(
                StepLine::new("files", "update", "src/a.rs").called("item_4")
            )]
        );
        let ev = parse(
            r#"{"type":"item.completed","item":{"id":"item_5","type":"agent_message","text":"Done."}}"#,
        );
        assert_eq!(ev, vec![CliEvent::Text("Done.".into())]);
        let ev = parse(
            r#"{"type":"turn.completed","usage":{"input_tokens":1000,"cached_input_tokens":10,"cache_write_input_tokens":0,"output_tokens":10,"reasoning_output_tokens":5}}"#,
        );
        assert_eq!(
            ev[0],
            CliEvent::Usage {
                input: 1000,
                output: 15,
                cache_read: 10,
                cache_write: 0,
                model: None
            }
        );
        assert!(matches!(ev[1], CliEvent::TurnDone { ok: true, .. }));
    }

    #[test]
    fn reasoning_is_thinking() {
        let ev = parse(
            r#"{"type":"item.completed","item":{"id":"item_1","type":"reasoning","text":"Look at the failing test."}}"#,
        );
        assert_eq!(
            ev,
            vec![CliEvent::Thinking("Look at the failing test.".into())]
        );
        assert!(parse(
            r#"{"type":"item.completed","item":{"id":"item_2","type":"reasoning","text":""}}"#
        )
        .is_empty());
    }

    #[test]
    fn a_retry_notice_is_not_a_failure() {
        assert!(parse(r#"{"type":"error","message":"Reconnecting... 2/5"}"#).is_empty());
    }

    #[test]
    fn a_usage_limit_failure_pauses() {
        let ev = parse(
            r#"{"type":"turn.failed","error":{"message":"You've hit your usage limit. Try again at 3pm."}}"#,
        );
        assert_eq!(
            ev,
            vec![CliEvent::TurnDone {
                ok: false,
                text: String::new(),
                error: Some("planLimit".into())
            }]
        );
    }

    #[test]
    fn argv_mounts_context_through_the_proxy_never_the_grant() {
        let exe = PathBuf::from("/opt/context-machine");
        let gf = PathBuf::from("/runs/j/grant");
        let wd = PathBuf::from("/srv/code/wt");
        let p = CodexPlan {
            workdir: &wd,
            resume_thread: None,
            runner_exe: &exe,
            grant_file: &gf,
            endpoint: "https://x/mcp",
            network: false,
            read_only: false,
            prompt: "fix it",
            prompt_on_stdin: false,
            model: None,
            brought: false,
            boxed: false,
        };
        let a = args(&p);
        let joined = a.join(" ");
        assert!(joined.contains("--sandbox workspace-write"));
        assert!(joined.contains("sandbox_workspace_write.network_access=false"));
        assert!(joined.contains(r#"mcp_servers.context.command="/opt/context-machine""#));
        assert!(joined.contains(r#""--grant-file", "/runs/j/grant""#));
        assert_eq!(a.last().unwrap(), "fix it");
        let r = args(&CodexPlan {
            resume_thread: Some("t1"),
            ..p
        });
        assert_eq!(&r[..3], &["exec", "resume", "t1"]);
        for turn in [&a, &r] {
            assert!(turn.contains(
                &"mcp_servers.context.default_tools_approval_mode=\"approve\"".to_string()
            ));
        }
        assert!(!r.join(" ").contains("--cd"));
        // `codex exec resume` refuses `--sandbox`, and without the setting it would take the person's own default.
        assert!(!r.join(" ").contains("--sandbox"));
        assert!(r.contains(&"sandbox_mode=\"workspace-write\"".to_string()));
        // On the environment's login the person's own settings could send the run round the forwarder.
        assert!(!a.contains(&crate::logins::CODEXS_ARG.to_string()));
        let brought = args(&CodexPlan { brought: true, ..p });
        assert!(brought.contains(&crate::logins::CODEXS_ARG.to_string()));
        let words = args(&CodexPlan {
            prompt_on_stdin: true,
            ..p
        });
        assert_eq!(words.last().unwrap(), "-");
        assert!(!words.iter().any(|w| w.contains("fix it")));
    }

    #[test]
    fn a_thread_that_is_gone_is_told_from_words_about_one() {
        // What codex-cli 0.180 printed, for a thread that was never there.
        assert!(thread_gone(
            "Error: thread/resume: thread/resume failed: no rollout found for thread id t1 (code -32600)"
        ));
        assert!(!thread_gone(
            r#"{"type":"item.completed","item":{"text":"no rollout found for thread id t1"}}"#
        ));
    }

    #[test]
    fn usage_is_reported_per_turn() {
        assert_eq!(usage_delta((100, 10), (150, 12)), (50, 2));
        assert_eq!(usage_delta((100, 10), (40, 3)), (40, 3));
    }

    #[test]
    fn says_which_call_failed() {
        let done = |item: &str| parse(&format!(r#"{{"type":"item.completed","item":{item}}}"#));
        let failed = |id: &str| CliEvent::CallFailed(id.into());
        for (item, id) in [
            (
                r#"{"id":"item_1","type":"command_execution","command":"false","exit_code":1,"status":"failed"}"#,
                "item_1",
            ),
            (
                r#"{"id":"item_2","type":"command_execution","command":"rm x","exit_code":null,"status":"declined"}"#,
                "item_2",
            ),
            (
                r#"{"id":"item_3","type":"mcp_tool_call","server":"context","tool":"write","status":"failed"}"#,
                "item_3",
            ),
        ] {
            assert_eq!(done(item), vec![failed(id)]);
            let fine = item
                .replace("failed", "completed")
                .replace("declined", "completed");
            assert_eq!(done(&fine), vec![]);
        }
        // Its steps come with the end, so each is followed by its own failure.
        let two = r#"{"id":"item_4","type":"file_change","changes":[{"path":"a","kind":"add"},{"path":"b","kind":"add"}],"status":"failed"}"#;
        let step =
            |path: &str| CliEvent::Step(StepLine::new("files", "add", path).called("item_4"));
        assert_eq!(
            done(two),
            vec![step("a"), failed("item_4"), step("b"), failed("item_4")]
        );
    }
}
