//! What this Mac answers, and that it does each thing once.

use std::collections::{BTreeMap, HashSet, VecDeque};
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex, PoisonError};

use serde_json::Value;

/// Why an ask was not done. `code` is lowercase letters and underscores, which
/// is all the gateway logs; `message` reaches the code that asked, so it never
/// carries a path or a word of a text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AskError {
    pub code: &'static str,
    pub message: Option<String>,
}

impl AskError {
    pub fn new(code: &'static str) -> Self {
        Self {
            code,
            message: None,
        }
    }

    pub fn saying(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: Some(message.into()),
        }
    }
}

type Answering = Pin<Box<dyn Future<Output = Result<Value, AskError>> + Send>>;
type Handler = Arc<dyn Fn(Value) -> Answering + Send + Sync>;

/// How many ids are remembered. The gateway makes a new one for every ask, so
/// a repeat can only come close behind the first.
const SEEN_KEPT: usize = 1_000;

/// The ops this Mac offers, by exact name.
#[derive(Default)]
pub struct Ops {
    handlers: BTreeMap<String, Handler>,
    seen: Mutex<Seen>,
}

#[derive(Default)]
struct Seen {
    ids: HashSet<String>,
    order: VecDeque<String>,
}

impl Ops {
    pub fn new() -> Self {
        Self::default()
    }

    /// Offers `op`, such as `texts.search`. Asks run side by side, so a slow one holds up nothing else.
    pub fn on<F, A>(mut self, op: &str, handle: F) -> Self
    where
        F: Fn(Value) -> A + Send + Sync + 'static,
        A: Future<Output = Result<Value, AskError>> + Send + 'static,
    {
        let handler: Handler = Arc::new(move |args| Box::pin(handle(args)));
        self.handlers.insert(op.to_owned(), handler);
        self
    }

    pub(crate) fn names(&self) -> Vec<&str> {
        self.handlers.keys().map(String::as_str).collect()
    }

    pub(crate) fn handler(&self, op: &str) -> Option<Handler> {
        self.handlers.get(op).cloned()
    }

    /// Whether this id is new. True once only, for every connection together.
    pub(crate) fn first(&self, id: &str) -> bool {
        let mut seen = self.seen.lock().unwrap_or_else(PoisonError::into_inner);
        if !seen.ids.insert(id.to_owned()) {
            return false;
        }
        seen.order.push_back(id.to_owned());
        if seen.order.len() > SEEN_KEPT {
            if let Some(oldest) = seen.order.pop_front() {
                seen.ids.remove(&oldest);
            }
        }
        true
    }
}
