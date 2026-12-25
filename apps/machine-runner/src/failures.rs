//! Which of a run's calls came back marked as failed (docs/decisions/app-and-console/node-runs.md).
//!
//! A failure comes after its step was sent, so it goes with the run's result, which is kept and sent again after a
//! dropped connection. It says a call did not report that it worked, never that it did nothing: a time-out and a lost
//! connection are marked just as a refusal is.

use crate::cli::StepLine;
use crate::protocol::CallName;
use std::collections::{BTreeMap, HashMap};

/// The most steps, and the most different calls, that one result carries beside its answer.
const STEPS: usize = 200;
const CALLS: usize = 50;

#[derive(Debug, Default, PartialEq)]
pub struct Failures {
    pub steps: Option<Vec<u64>>,
    pub calls: Option<Vec<CallName>>,
}

#[derive(Default)]
struct Tally {
    made: u64,
    failed: u64,
}

#[derive(Default)]
pub struct Calls {
    /// Calls not known to have failed, by the tool's own id. A later turn of Codex uses an id again: the newer is meant.
    open: HashMap<String, (u64, CallName)>,
    tally: BTreeMap<CallName, Tally>,
    steps: Vec<u64>,
}

impl Calls {
    pub fn began(&mut self, step: &StepLine, seq: u64) {
        let name = CallName {
            tool: step.tool.clone(),
            action: Some(step.action.clone()).filter(|a| !a.is_empty()),
        };
        self.tally.entry(name.clone()).or_default().made += 1;
        self.open.insert(step.call.clone(), (seq, name));
    }

    /// Counted once, however often it is said.
    pub fn failed(&mut self, id: &str) {
        let Some((seq, name)) = self.open.remove(id) else {
            return;
        };
        self.steps.push(seq);
        self.tally.entry(name).or_default().failed += 1;
    }

    pub fn failures(&self) -> Failures {
        let calls: Vec<CallName> = self
            .tally
            .iter()
            .filter(|(_, t)| t.failed == t.made)
            .map(|(name, _)| name.clone())
            .take(CALLS)
            .collect();
        let newest = &self.steps[self.steps.len().saturating_sub(STEPS)..];
        Failures {
            steps: Some(newest.to_vec()).filter(|s| !s.is_empty()),
            calls: Some(calls).filter(|c| !c.is_empty()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn step(tool: &str, action: &str, id: &str) -> StepLine {
        StepLine::new(tool, action, "").called(id)
    }

    fn name(tool: &str, action: &str) -> CallName {
        CallName {
            tool: tool.into(),
            action: Some(action.into()),
        }
    }

    #[test]
    fn one_call_that_did_not_fail_clears_its_tool_and_action() {
        let mut c = Calls::default();
        c.began(&step("context", "write", "a"), 1);
        c.began(&step("context", "fetch", "b"), 2);
        c.failed("a");
        c.failed("a");
        c.failed("nobody");
        let f = c.failures();
        assert_eq!(f.steps, Some(vec![1]));
        assert_eq!(f.calls, Some(vec![name("context", "write")]));
        // The same call again, and this one is not said to have failed.
        c.began(&step("context", "write", "c"), 3);
        c.failed("a");
        let f = c.failures();
        assert_eq!((f.steps, f.calls), (Some(vec![1]), None));
    }

    #[test]
    fn an_id_used_again_means_the_newer_call() {
        let mut c = Calls::default();
        c.began(&step("shell", "run", "item_0"), 1);
        c.began(&step("context", "write", "item_0"), 2);
        c.failed("item_0");
        let f = c.failures();
        assert_eq!(
            (f.steps, f.calls),
            (Some(vec![2]), Some(vec![name("context", "write")]))
        );
    }

    #[test]
    fn nothing_failed_says_nothing_and_a_long_list_keeps_the_newest() {
        let mut c = Calls::default();
        c.began(&step("shell", "run", "a"), 1);
        assert_eq!(c.failures(), Failures::default());
        for n in 2..=300 {
            c.began(&step("shell", "run", &n.to_string()), n);
            c.failed(&n.to_string());
        }
        let steps = c.failures().steps.unwrap();
        assert_eq!((steps.len(), steps[0], steps[199]), (200, 101, 300));
    }
}
