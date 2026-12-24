//! `window.desktop.offlineStore`: the copy of the notes, and of typing not sent yet, on this computer.

use std::path::Path;
use std::sync::Arc;

use async_trait::async_trait;
use context_desktop_bridge::services::{Answer, OfflineService};
use context_offline_store::Stores;
use serde_json::Value;

const NO_ANSWER: &str = "This computer's storage did not answer.";

struct Offline(Arc<Stores>);

/// `None` when it will not open. The page then keeps to the browser's storage.
pub fn open(data_dir: &Path) -> Option<Arc<dyn OfflineService>> {
    match Stores::open(&data_dir.join("offline")) {
        Ok(stores) => Some(Arc::new(Offline(Arc::new(stores)))),
        Err(why) => {
            eprintln!("[offline] {why}");
            None
        }
    }
}

#[async_trait]
impl OfflineService for Offline {
    async fn call(&self, asked: Value) -> Answer<Value> {
        let stores = self.0.clone();
        // The disk is waited for, so not on a thread the rest of the app needs.
        tokio::task::spawn_blocking(move || stores.call(asked))
            .await
            .map_err(|_| NO_ANSWER.to_owned())?
            .map_err(|why| {
                eprintln!("[offline] {why}");
                NO_ANSWER.to_owned()
            })
    }
}
