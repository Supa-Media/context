//! `window.desktop.offlineStore`: the copy of the notes, and of typing not sent yet, on this computer.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use async_trait::async_trait;
use context_desktop_bridge::services::{Answer, OfflineService};
use context_offline_store::Stores;
use serde_json::Value;

use crate::picture;

const NO_ANSWER: &str = "This computer's storage did not answer.";

/// The app's own, and no business of the notes' store.
const FORGET_PICTURE: &str = "forgetPicture";

struct Offline {
    stores: Arc<Stores>,
    data_dir: PathBuf,
}

/// The page is forgetting what this computer holds, so the picture goes too.
fn forgets(asked: &Value) -> bool {
    matches!(
        asked["call"].as_str(),
        Some(FORGET_PICTURE | "clearAll" | "forgetWorkspace")
    )
}

/// `None` when it will not open. The page then keeps to the browser's storage.
pub fn open(data_dir: &Path) -> Option<Arc<dyn OfflineService>> {
    match Stores::open(&data_dir.join("offline")) {
        Ok(stores) => Some(Arc::new(Offline {
            stores: Arc::new(stores),
            data_dir: data_dir.to_owned(),
        })),
        Err(why) => {
            eprintln!("[offline] {why}");
            None
        }
    }
}

#[async_trait]
impl OfflineService for Offline {
    async fn call(&self, asked: Value) -> Answer<Value> {
        if forgets(&asked) {
            picture::forget(&self.data_dir);
        }
        if asked["call"] == FORGET_PICTURE {
            return Ok(Value::Null);
        }
        let stores = self.stores.clone();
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn signing_out_takes_the_picture_with_it() {
        let folder = std::env::temp_dir().join(format!("context-stores-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let offline = open(&folder).unwrap();
        let picture = folder.join("offline/last-look");
        for (call, left) in [
            (json!({ "call": "roots" }), true),
            (
                json!({ "call": "forgetWorkspace", "workspaceId": "w" }),
                false,
            ),
            (json!({ "call": "clearAll" }), false),
            (json!({ "call": "forgetPicture" }), false),
        ] {
            std::fs::write(&picture, "x").unwrap();
            offline.call(call.clone()).await.unwrap();
            assert_eq!(picture.exists(), left, "{call}");
        }
        // Windows deletes nothing that is still open.
        drop(offline);
        std::fs::remove_dir_all(folder).unwrap();
    }
}
