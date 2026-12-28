//! The one way out of a box: a socket file, from the box's own loopback to the
//! run's forwarder.
//!
//! The forwarder listens on this computer's loopback, which a box has no part
//! of. So there are two ends: `Host`, beside the run, which opens that one port
//! for that one socket file, and `inside`, the box's first program, which
//! listens on the same port of the box's loopback, starts the tool and ends with
//! it. Neither reads what passes.

use super::environment;
use anyhow::{bail, Context, Result};
use std::io;
use std::net::Ipv4Addr;
use std::os::unix::process::ExitStatusExt;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::net::{TcpListener, TcpStream, UnixListener, UnixStream};
use tokio::process::Command;
use tokio::signal::unix::{signal, SignalKind};
use tokio::task::{JoinHandle, JoinSet};

/// More than a run's forwarder takes, so that is where a run is held back.
const MOST_OPEN: usize = 600;

/// This computer's end. It closes, with every connection, when dropped.
pub struct Host {
    socket: PathBuf,
    task: JoinHandle<()>,
}

impl Host {
    pub fn open(socket: &Path, port: u16) -> io::Result<Host> {
        let _ = std::fs::remove_file(socket);
        let listener = UnixListener::bind(socket)?;
        let task = tokio::spawn(async move {
            // Held by this task alone, so they end with it.
            let mut open = JoinSet::new();
            loop {
                while open.try_join_next().is_some() {}
                if open.len() >= MOST_OPEN {
                    let _ = open.join_next().await;
                    continue;
                }
                let Ok((mut from, _)) = listener.accept().await else {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                };
                open.spawn(async move {
                    if let Ok(mut to) = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await {
                        let _ = tokio::io::copy_bidirectional(&mut from, &mut to).await;
                    }
                });
            }
        });
        Ok(Host {
            socket: socket.to_path_buf(),
            task,
        })
    }
}

impl Drop for Host {
    fn drop(&mut self) {
        self.task.abort();
        let _ = std::fs::remove_file(&self.socket);
    }
}

/// `context-machine box-door`: the box's own end. Returns the tool's exit code. It starts nothing before the way out is
/// open, and passes on the interrupt and the stop the runner sends.
pub async fn inside(
    port: u16,
    socket: PathBuf,
    environment: Option<PathBuf>,
    tool: &[String],
) -> Result<i32> {
    let Some((exe, args)) = tool.split_first() else {
        bail!("nothing to run");
    };
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
        .await
        .context("this is only for the inside of a box")?;
    tokio::spawn(async move {
        loop {
            let Ok((mut from, _)) = listener.accept().await else {
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            };
            let socket = socket.clone();
            tokio::spawn(async move {
                if let Ok(mut to) = UnixStream::connect(socket).await {
                    let _ = tokio::io::copy_bidirectional(&mut from, &mut to).await;
                }
            });
        }
    });
    let mut interrupt = signal(SignalKind::interrupt())?;
    let mut stop = signal(SignalKind::terminate())?;
    let mut tool = Command::new(exe);
    tool.args(args).process_group(0);
    // Going on when the tool ends, it ends with the box.
    let mut _beside = None;
    if let Some(file) = environment {
        let environment = environment::read(&file).context("its environment can't be read")?;
        environment::variables(&environment, &mut tool);
        _beside = environment::prepare(&environment).and_then(|mut cmd| cmd.spawn().ok());
    }
    let mut child = tool
        .spawn()
        .with_context(|| format!("{exe} did not start"))?;
    let pid = child.id().map(|pid| pid as i32);
    let pass = |number: i32| {
        if let Some(pid) = pid {
            // SAFETY: signalling our own child, not yet waited for.
            unsafe { libc::kill(pid, number) };
        }
    };
    loop {
        tokio::select! {
            ended = child.wait() => {
                let ended = ended?;
                return Ok(ended.code().unwrap_or_else(|| 128 + ended.signal().unwrap_or(0)));
            }
            _ = interrupt.recv() => pass(libc::SIGINT),
            _ = stop.recv() => pass(libc::SIGTERM),
        }
    }
}
