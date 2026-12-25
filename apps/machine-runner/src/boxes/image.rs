//! What a box is made from: the tools, built on the server itself from the list
//! in `box/Containerfile`, and built again every week so neither they nor the
//! system under them grow old. A run never waits for it or fetches anything.

use super::{podman, said};
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncWriteExt;

pub const NAME: &str = "localhost/context-box:now";
const LIST: &str = include_str!("../../box/Containerfile");
/// An image built from an older list is built again at once.
const LIST_LABEL: &str = "context-machine.list";
const WEEK_S: u64 = 7 * 24 * 60 * 60;
/// A first build downloads about two gigabytes.
const WITHIN: Duration = Duration::from_secs(60 * 60);

fn list_id() -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(LIST)
        .iter()
        .take(8)
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub async fn here() -> bool {
    said(&["image", "exists", NAME], Duration::from_secs(30))
        .await
        .is_ok()
}

/// Whether to build: none here, one from another list, or one a week old.
async fn due() -> bool {
    let ask = format!("{{{{.Created.Unix}}}} {{{{index .Labels \"{LIST_LABEL}\"}}}}");
    let answer = said(
        &["image", "inspect", "--format", &ask, NAME],
        Duration::from_secs(30),
    )
    .await;
    answer.map_or(true, |answer| old(&answer, crate::machine::now_ms() / 1000))
}

fn old(answer: &str, now_s: u64) -> bool {
    let (at, list) = answer.split_once(' ').unwrap_or((answer, ""));
    list != list_id() || at.parse::<u64>().map_or(true, |at| at + WEEK_S < now_s)
}

/// Builds the image when it is due. The one in use stays until the new one is whole, so a failed build changes nothing.
pub async fn renew(empty: &Path) -> Result<(), String> {
    if !due().await {
        return Ok(());
    }
    crate::state::make_private_dir(empty).map_err(|e| e.to_string())?;
    eprintln!("building the box's image; this takes a few minutes");
    let mut cmd = podman();
    cmd.args(["build", "--pull=always", "--no-cache", "--layers=false"])
        .arg(format!("--label={LIST_LABEL}={}", list_id()))
        .args(["--tag", NAME, "--file", "-"])
        // An empty folder: nothing of this computer's can be copied into it.
        .arg(empty)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|_| "podman is not installed")?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(LIST.as_bytes()).await;
    }
    let out = tokio::time::timeout(WITHIN, child.wait_with_output())
        .await
        .map_err(|_| "the build took over an hour")?
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        let why = String::from_utf8_lossy(&out.stderr);
        let last: Vec<&str> = why.lines().rev().take(3).collect();
        return Err(last.into_iter().rev().collect::<Vec<_>>().join(" / "));
    }
    // The old one, and what the build left behind.
    let _ = said(&["image", "prune", "--force"], Duration::from_secs(300)).await;
    eprintln!("the box's image is ready");
    Ok(())
}
