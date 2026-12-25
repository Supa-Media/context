//! The kernel calls a box may make: podman's own list, less what makes a new
//! world inside one. Podman lets a container make user namespaces, in which a
//! program is root of its own and reaches kernel code nobody else can, and that
//! is where most ways out of a container have started. No tool here needs it.
//!
//! It is made from the list on this computer, so what podman's updates add or
//! take away holds here too.

use serde_json::{json, Value};
use std::path::Path;

const TAKEN_OUT: &[&str] = &[
    "unshare",
    "setns",
    "mount",
    "umount",
    "umount2",
    "pivot_root",
    "fsopen",
    "fsmount",
    "fsconfig",
    "fspick",
    "move_mount",
    "open_tree",
    "mount_setattr",
    "bpf",
    "perf_event_open",
    "userfaultfd",
    "keyctl",
    "add_key",
    "request_key",
    // Its flags are behind a pointer, where a filter can't look. Every library goes on to `clone` when it is missing.
    "clone3",
    "clone",
];
/// `CLONE_NEW*`, every one: a process or a thread is made without them.
const NEW_WORLDS: u64 = 0x7e02_0000;

/// Podman's list with those out, or None when it is not a list this knows how to read.
fn without(mut list: Value) -> Option<Value> {
    if list["defaultAction"] != "SCMP_ACT_ERRNO" {
        return None;
    }
    let rules = list["syscalls"].as_array_mut()?;
    let mut had_clone = false;
    for rule in rules.iter_mut() {
        let names = rule["names"].as_array_mut()?;
        names.retain(|name| {
            had_clone |= name == "clone";
            !TAKEN_OUT.iter().any(|out| name == out)
        });
    }
    rules.retain(|rule| rule["names"].as_array().is_some_and(|n| !n.is_empty()));
    rules.push(json!({
        "names": ["clone"],
        "action": "SCMP_ACT_ALLOW",
        "args": [{ "index": 0, "value": NEW_WORLDS, "valueTwo": 0, "op": "SCMP_CMP_MASKED_EQ" }],
    }));
    // Missing, not refused: that is the answer a library goes on from.
    let refused: Vec<&&str> = TAKEN_OUT
        .iter()
        .filter(|n| !n.starts_with("clone"))
        .collect();
    rules.push(
        json!({ "names": refused, "action": "SCMP_ACT_ERRNO", "errnoRet": 1, "errno": "EPERM" }),
    );
    rules.push(json!({ "names": ["clone3"], "action": "SCMP_ACT_ERRNO", "errnoRet": 38, "errno": "ENOSYS" }));
    had_clone.then_some(list)
}

/// Writes the box's list to `to`, from podman's at `from`.
pub fn write(from: &Path, to: &Path) -> Result<(), String> {
    let text = std::fs::read(from).map_err(|_| "podman's system-call filter is not there")?;
    let list = serde_json::from_slice(&text)
        .ok()
        .and_then(without)
        .ok_or("podman's system-call filter can't be read")?;
    crate::state::write_private(to, list.to_string().as_bytes()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_that_makes_a_new_world_is_left_in() {
        let list = json!({
            "defaultAction": "SCMP_ACT_ERRNO", "defaultErrnoRet": 38,
            "syscalls": [
                { "names": ["read", "clone", "clone3", "unshare", "mount"], "action": "SCMP_ACT_ALLOW" },
                { "names": ["setns"], "action": "SCMP_ACT_ALLOW", "includes": { "caps": ["CAP_SYS_ADMIN"] } },
            ],
        });
        let list = without(list).unwrap();
        let rules = list["syscalls"].as_array().unwrap();
        let allowed: Vec<&Value> = rules
            .iter()
            .filter(|r| r["action"] == "SCMP_ACT_ALLOW")
            .collect();
        assert_eq!(allowed.len(), 2);
        assert_eq!(allowed[0]["names"], json!(["read"]));
        assert_eq!(allowed[1]["names"], json!(["clone"]));
        assert_eq!(allowed[1]["args"][0]["value"], 2_114_060_288u64);
        // One that allows what it does not name, or never named `clone`, is not podman's.
        for other in [
            json!({ "defaultAction": "SCMP_ACT_ALLOW", "syscalls": [{ "names": ["clone"] }] }),
            json!({ "defaultAction": "SCMP_ACT_ERRNO", "syscalls": [{ "names": ["read"] }] }),
            json!({}),
        ] {
            assert!(without(other).is_none());
        }
    }
}
