//! A coding tool's own process: how it starts, here or in its box, and how it is talked to and stopped.

use crate::boxes::Boxed;
use crate::logins::RunEnv;
use std::path::PathBuf;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::mpsc;

/// The environment's logins a run starts with, and its box on a server.
pub(super) type Place<'a> = (Option<&'a RunEnv>, Option<&'a Boxed>);

pub(super) fn spawn(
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
pub(super) async fn kill_group(child: &mut Child) {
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

pub(super) fn sigint(child: &Child) {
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
pub(super) async fn write_line(stdin: &mut Option<ChildStdin>, line: String) -> bool {
    if let Some(s) = stdin.as_mut() {
        if s.write_all(format!("{line}\n").as_bytes()).await.is_err() || s.flush().await.is_err() {
            *stdin = None;
        }
    }
    stdin.is_some()
}
