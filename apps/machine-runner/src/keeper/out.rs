//! What goes out to the gateway, and the worker heard all the while.
//!
//! A gateway that has stopped reading takes nothing for as long as the time limit lets it. A run may end in that time,
//! and its forwarder closes then, not when the gateway comes back to life. So while anything goes out the worker's
//! lines are read as they come: what they do to the forwarders happens at once, and the frames among them wait here,
//! in order.

use super::{from_worker, Line, Pair, Runs, LONGEST_LINE, WORKER_GONE};
use crate::conn::Link;
use crate::protocol::RunnerMsg;
use anyhow::{bail, Context, Result};
use std::collections::VecDeque;
use std::future::Future;
use std::time::Duration;

/// How long the gateway may take to pick up one frame or ping. Then the connection ends.
const TAKEN_WITHIN: Duration = Duration::from_secs(20);
/// Frames kept waiting, in bytes. Past it the connection ends too: a result is kept on disk and asked for again.
const MOST_WAITING: usize = 2 * LONGEST_LINE;

/// The worker's frames of one connection that have not gone out yet.
#[derive(Default)]
pub struct Out {
    waiting: VecDeque<String>,
    bytes: usize,
}

impl Out {
    /// Whether everything has gone out. Only then is more read from the worker, so it waits for a slow line as before.
    pub fn idle(&self) -> bool {
        self.waiting.is_empty()
    }

    /// One line of the worker's: done at once, and kept if it is for the gateway.
    pub async fn take(&mut self, line: Line, worker: &mut Pair, runs: &mut Runs) -> Result<()> {
        let said = from_worker(&line, worker, runs).await?;
        let Line::Gateway(frame) = line else {
            return Ok(());
        };
        // Only what a runner may say, and one hello for each connection: the keeper's. So are the answers about workspaces.
        if matches!(
            said,
            Some(RunnerMsg::Hello(_) | RunnerMsg::Hosted(_)) | None
        ) {
            eprintln!("dropped a frame no runner sends");
            return Ok(());
        }
        self.bytes += frame.len();
        if self.bytes > MOST_WAITING {
            bail!("the gateway reads too slowly");
        }
        self.waiting.push_back(frame);
        Ok(())
    }

    /// A frame of the keeper's own.
    pub fn own(&mut self, frame: String) {
        self.bytes += frame.len();
        self.waiting.push_back(frame);
    }

    /// Sends the frame that has waited longest.
    pub async fn next(
        &mut self,
        link: &mut impl Link,
        worker: &mut Pair,
        runs: &mut Runs,
    ) -> Result<()> {
        let Some(frame) = self.waiting.pop_front() else {
            return Ok(());
        };
        self.bytes -= frame.len();
        self.during(link.say(frame), worker, runs).await
    }

    /// Waits for something on its way to the gateway, a while and no longer, and hears the worker meanwhile.
    pub async fn during(
        &mut self,
        going: impl Future<Output = Result<()>>,
        worker: &mut Pair,
        runs: &mut Runs,
    ) -> Result<()> {
        let going = tokio::time::timeout(TAKEN_WITHIN, going);
        tokio::pin!(going);
        loop {
            tokio::select! {
                gone = &mut going => return gone.context("the gateway stopped reading")?,
                line = worker.next() => {
                    self.take(line.context(WORKER_GONE)?, worker, runs).await?;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests;
