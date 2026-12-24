//! Hearing that Messages wrote something.

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use std::path::Path;

/// Calls `changed` whenever something in the folder may have changed, until dropped.
pub struct Watch(#[allow(dead_code)] RecommendedWatcher);

impl Watch {
    /// `None` when the folder cannot be watched; the timer still finds new texts.
    pub fn on(folder: &Path, changed: impl Fn() + Send + 'static) -> Option<Self> {
        let mut watcher = notify::recommended_watcher(move |_| changed()).ok()?;
        watcher.watch(folder, RecursiveMode::NonRecursive).ok()?;
        Some(Self(watcher))
    }
}
