//! What the runner answers for a turn or a helper (docs/decisions/app-and-console/node-runs.md): a message nobody can
//! read, a question about a run, and an older part stopped for a newer one.

use super::*;

impl Machine {
    pub(super) async fn nobody_reads(&self, run_id: String, message_id: String) {
        let _ = self
            .out
            .send(RunnerMsg::Delivered(Delivered {
                run_id,
                message_id,
                state: DeliveredState::Gone,
            }))
            .await;
    }

    /// `checkRun`: a run's own loop answers for it, so a stuck one stays unanswered. One that is over says so and its
    /// result goes again, in case the first went to a socket that had died.
    pub(super) async fn check_run(&self, c: CheckRun) {
        if self
            .input(&c.run_id, RunInput::Check(c.ask_id.clone()))
            .await
        {
            return;
        }
        let result = valid_id(&c.run_id)
            .then(|| self.kept_result(&c.run_id))
            .flatten();
        // Between its loop ending and its result being kept, a run is neither: said by nobody, never `unknown`.
        if result.is_none() && self.inner.lock().await.running.contains_key(&c.run_id) {
            return;
        }
        let state = if result.is_some() {
            RunPhase::Ended
        } else {
            RunPhase::Unknown
        };
        let _ = self
            .out
            .send(RunnerMsg::RunState(RunState {
                ask_id: c.ask_id,
                run_id: c.run_id,
                state,
                idle_ms: None,
            }))
            .await;
        if let Some(r) = result {
            let _ = self.out.send(RunnerMsg::Result(r)).await;
        }
    }

    pub(super) fn kept_result(&self, run_id: &str) -> Option<RunResult> {
        let raw = std::fs::read(run::result_path(&self.state, run_id)).ok()?;
        serde_json::from_slice(&raw).ok()
    }

    /// Stops an older part of the same turn or helper before a newer one starts. False when it would not stop.
    pub(super) async fn replace(&self, job_id: &str) -> bool {
        for _ in 0..100 {
            let older: Vec<String> = {
                let inner = self.inner.lock().await;
                inner
                    .nodes
                    .iter()
                    .filter(|(_, job)| *job == job_id)
                    .map(|(run, _)| run.clone())
                    .collect()
            };
            if older.is_empty() {
                return true;
            }
            for run in older {
                self.input(&run, RunInput::Cancel).await;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        false
    }
}
