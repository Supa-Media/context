//! The worker's asks for a run's forwarder, and the keeper's answers.

use super::{runs::Said, write_line, Local, Writer};
use crate::logins::{Held, Source};
use anyhow::{Context, Result};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};

/// Opening one is a moment's work in the keeper.
const ANSWERED_WITHIN: Duration = Duration::from_secs(30);

type Waiting = HashMap<u64, oneshot::Sender<Option<Said>>>;

/// Who waits for which answer.
#[derive(Clone, Default)]
pub struct Asks(Arc<Mutex<Waiting>>);

impl Asks {
    /// Hands an answer to who asked. False when the line is something else.
    pub fn answered(&self, line: &str) -> bool {
        let Some(Ok(Local::Logins { ask, opened })) =
            line.strip_prefix('l').map(serde_json::from_str)
        else {
            return false;
        };
        let asked = self.0.lock().expect("asks").remove(&ask);
        if let Some(asked) = asked {
            // Nobody there any more: their `Closes` has already asked for it to be closed.
            let _ = asked.send(opened);
        }
        true
    }
}

/// Tells the keeper the run is done with its forwarder. Made before the ask, so an ask given up half way is closed too.
struct Closes {
    ask: u64,
    run: String,
    asks: Asks,
    say: mpsc::UnboundedSender<Local>,
}

impl Drop for Closes {
    fn drop(&mut self) {
        self.asks.0.lock().expect("asks").remove(&self.ask);
        let run = std::mem::take(&mut self.run);
        let _ = self.say.send(Local::CloseLogins { run });
    }
}

pub fn asker(asks: Asks, writer: Writer) -> Source {
    // One queue, so a close never overtakes its open, and a `Drop` can write.
    let (say, mut said) = mpsc::unbounded_channel::<Local>();
    tokio::spawn(async move {
        while let Some(word) = said.recv().await {
            let Ok(word) = serde_json::to_string(&word) else {
                continue;
            };
            if write_line(&writer, 'l', &word).await.is_err() {
                return;
            }
        }
    });
    Arc::new(move |run| Box::pin(opened(run, asks.clone(), say.clone())))
}

async fn opened(run: String, asks: Asks, say: mpsc::UnboundedSender<Local>) -> Result<Held> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let ask = NEXT.fetch_add(1, Ordering::Relaxed);
    let (tx, answer) = oneshot::channel();
    asks.0.lock().expect("asks").insert(ask, tx);
    let closes = Closes {
        ask,
        run: run.clone(),
        asks,
        say,
    };
    closes
        .say
        .send(Local::OpenLogins { ask, run })
        .context("the keeper is gone")?;
    let opened = tokio::time::timeout(ANSWERED_WITHIN, answer)
        .await
        .context("the keeper did not answer")?
        .context("the keeper is gone")?
        .context("the keeper opened no forwarder for this run")?;
    Ok(Held {
        opened: opened.into(),
        closes: Box::new(closes),
    })
}
