//! An approval is spent only at the pinned gateway, under this Mac's own
//! credential. The renderer neither picks nor learns the persistent server id.
use super::{credential, Owner, TokenSource};
use context_engine::device::Device;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{sync::Mutex, time::Duration};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    workspace_id: String,
    approval: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Workspace {
    workspace_id: String,
    name: String,
    slug: String,
}

fn publish(
    tokens: &dyn TokenSource,
    owner: &Owner,
    device: &Mutex<Device>,
    expected: &str,
    server: &str,
    reply: Workspace,
) -> Result<(), u16> {
    let mut device = device.lock().map_err(|_| 503u16)?;
    if reply.workspace_id != expected || tokens.owner().as_ref() != Some(owner) {
        return Err(403);
    }
    device
        .account(Some(owner.local_partition().ok_or(401u16)?))
        .map_err(|_| 403u16)?;
    device
        .host(expected, server, &reply.name, &reply.slug)
        .map_err(|_| 503u16)
}

pub async fn host_workspace(
    tokens: &dyn TokenSource,
    device: &Mutex<Device>,
    payload: Value,
) -> Result<(), u16> {
    let request: Request = serde_json::from_value(payload).map_err(|_| 400u16)?;
    if request.approval.len() != 64
        || !request
            .approval
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err(400);
    }
    let held = credential(tokens).await?;
    let server = {
        let mut device = device.lock().map_err(|_| 503u16)?;
        if tokens.owner().as_ref() != Some(&held.owner) {
            return Err(403);
        }
        device
            .account(Some(held.owner.local_partition().ok_or(401u16)?))
            .map_err(|_| 403u16)?;
        device.reserve(&request.workspace_id).map_err(|_| 400u16)?
    };
    let body = json!({
        "workspaceId":request.workspace_id,
        "serverId":server,
        "approval":request.approval
    });
    let response = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| 503u16)?
        .post(format!("{}/device-workspace/host", held.base_url))
        .bearer_auth(&held.token)
        .json(&body)
        .send()
        .await
        .map_err(|_| 503u16)?;
    if response.status() == reqwest::StatusCode::UNAUTHORIZED {
        tokens.refused(&held.token).await;
    }
    if !response.status().is_success() {
        return Err(response.status().as_u16());
    }
    let reply = response.json().await.map_err(|_| 503u16)?;
    publish(
        tokens,
        &held.owner,
        device,
        &request.workspace_id,
        &server,
        reply,
    )
}

#[cfg(test)]
mod tests {
    use super::super::tests::SignedIn;
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};

    #[tokio::test]
    async fn untrusted_origin_switched_owner_and_wrong_workspace_never_publish() {
        let dir = tempfile::tempdir().unwrap();
        let tokens = SignedIn(AtomicBool::new(true));
        let owner = tokens.owner().unwrap();
        let device = Mutex::new(Device::new(dir.path().into()));
        let payload = json!({"workspaceId":"ws_one","approval":"ad".repeat(32)});
        assert_eq!(
            host_workspace(&tokens, &device, payload.clone()).await,
            Err(403)
        );
        assert!(std::fs::read_dir(dir.path()).unwrap().next().is_none());
        let mut injected = payload;
        injected["serverId"] = json!("chosen");
        assert_eq!(host_workspace(&tokens, &device, injected).await, Err(400));
        let server = {
            let mut db = device.lock().unwrap();
            db.account(owner.local_partition()).unwrap();
            db.reserve("ws_one").unwrap()
        };
        let bind = |id: &str| {
            publish(
                &tokens,
                &owner,
                &device,
                "ws_one",
                &server,
                Workspace {
                    workspace_id: id.into(),
                    name: "Example".into(),
                    slug: "example".into(),
                },
            )
        };
        assert_eq!(bind("ws_other"), Err(403));
        tokens.0.store(false, Ordering::Release);
        assert_eq!(bind("ws_one"), Err(403));
        assert_eq!(
            device.lock().unwrap().catalog().unwrap()["spaces"],
            json!([])
        );
        tokens.0.store(true, Ordering::Release);
        assert_eq!(bind("ws_one"), Ok(()));
    }
}
