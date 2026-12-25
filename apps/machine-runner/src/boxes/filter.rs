//! The kernel calls a box may make: podman's own list, less what makes a new
//! world inside one. Podman lets a container make user namespaces, in which a
//! program is root of its own and reaches kernel code nobody else can, and that
//! is where most ways out of a container have started. No tool here needs it.
//!
//! A network of its own keeps a box from the internet and the server, but not
//! every kind of socket belongs to a network: some reach the machine itself.
//! So a box opens the few kinds its tools use, and no other.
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
    // Allowed again below, for the kinds in `SOCKETS`. `socketcall` is the 32-bit way to it, with the kind behind a pointer.
    "socket",
    "socketcall",
    // They open sockets and files for a program where this filter doesn't look.
    "io_uring_setup",
    "io_uring_enter",
    "io_uring_register",
];
/// Answered as calls this kernel doesn't have, which is what a library goes on from.
const MISSING: &[&str] = &[
    "clone3",
    "socketcall",
    "io_uring_setup",
    "io_uring_enter",
    "io_uring_register",
];
/// On one computer, IPv4 and IPv6.
const SOCKETS: &[u64] = &[1, 2, 10];
/// Asks the kernel about the box's own network, by its protocol 0 and no other.
const NETLINK: u64 = 16;
/// The kernel reads 32 bits of a kind or a protocol, whatever a program puts above them.
const INT: u64 = 0xffff_ffff;
/// `CLONE_NEW*`, every one: a process or a thread is made without them.
const NEW_WORLDS: u64 = 0x7e02_0000;

/// Podman's list with those out, or None when it is not a list this knows how to read.
fn without(mut list: Value) -> Option<Value> {
    if list["defaultAction"] != "SCMP_ACT_ERRNO" {
        return None;
    }
    // No program here is a 32-bit one, and each older way to call the kernel has numbers and rules of its own.
    for arch in list["archMap"].as_array_mut()? {
        arch["subArchitectures"] = json!([]);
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
    let is = |index: u64, value: u64| json!({ "index": index, "value": INT, "valueTwo": value, "op": "SCMP_CMP_MASKED_EQ" });
    let mut opens = |args: Value| {
        rules.push(json!({ "names": ["socket"], "action": "SCMP_ACT_ALLOW", "args": args }))
    };
    for kind in SOCKETS {
        opens(json!([is(0, *kind)]));
    }
    opens(json!([is(0, NETLINK), is(2, 0)]));
    // `clone` and `socket` are allowed above for what they may do, and are refused by the list's own answer otherwise.
    let refused: Vec<&&str> = TAKEN_OUT
        .iter()
        .filter(|n| !MISSING.contains(n) && !["clone", "socket"].contains(n))
        .collect();
    rules.push(
        json!({ "names": refused, "action": "SCMP_ACT_ERRNO", "errnoRet": 1, "errno": "EPERM" }),
    );
    rules.push(
        json!({ "names": MISSING, "action": "SCMP_ACT_ERRNO", "errnoRet": 38, "errno": "ENOSYS" }),
    );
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
            "archMap": [{ "architecture": "SCMP_ARCH_X86_64", "subArchitectures": ["SCMP_ARCH_X86", "SCMP_ARCH_X32"] }],
            "syscalls": [
                { "names": ["read", "clone", "clone3", "unshare", "mount", "socketcall", "io_uring_setup"], "action": "SCMP_ACT_ALLOW" },
                { "names": ["socket"], "action": "SCMP_ACT_ALLOW", "args": [{ "index": 0, "value": 16, "valueTwo": 0, "op": "SCMP_CMP_NE" }] },
                { "names": ["setns"], "action": "SCMP_ACT_ALLOW", "includes": { "caps": ["CAP_SYS_ADMIN"] } },
            ],
        });
        let list = without(list).unwrap();
        let rules = list["syscalls"].as_array().unwrap();
        let allowed: Vec<&Value> = rules
            .iter()
            .filter(|r| r["action"] == "SCMP_ACT_ALLOW")
            .collect();
        assert_eq!(allowed.len(), 6);
        assert_eq!(allowed[0]["names"], json!(["read"]));
        assert_eq!(allowed[1]["names"], json!(["clone"]));
        assert_eq!(allowed[1]["args"][0]["value"], 2_114_060_288u64);
        // Everything taken out stays out, wherever podman's list names it.
        let every = json!({
            "defaultAction": "SCMP_ACT_ERRNO", "archMap": [],
            "syscalls": [{ "names": TAKEN_OUT, "action": "SCMP_ACT_ALLOW" }],
        });
        let every = without(every).unwrap();
        for rule in every["syscalls"].as_array().unwrap() {
            let names = rule["names"].as_array().unwrap();
            let held = rule["args"].as_array().is_some_and(|a| !a.is_empty());
            assert!(
                rule["action"] == "SCMP_ACT_ERRNO"
                    || held && (names == &[json!("clone")] || names == &[json!("socket")]),
                "{rule}"
            );
        }
        for name in [
            "keyctl",
            "bpf",
            "add_key",
            "request_key",
            "perf_event_open",
            "userfaultfd",
            "umount2",
            "pivot_root",
            "move_mount",
            "open_tree",
        ] {
            assert!(TAKEN_OUT.contains(&name), "{name}");
        }
        // The kinds of socket a box may open, and netlink only for its own network.
        let sockets: Vec<Vec<(u64, u64)>> = allowed[2..]
            .iter()
            .map(|rule| {
                assert_eq!(rule["names"], json!(["socket"]));
                let args = rule["args"].as_array().unwrap().iter();
                args.map(|a| {
                    assert_eq!(
                        (&a["value"], &a["op"]),
                        (&json!(INT), &json!("SCMP_CMP_MASKED_EQ"))
                    );
                    (
                        a["index"].as_u64().unwrap(),
                        a["valueTwo"].as_u64().unwrap(),
                    )
                })
                .collect()
            })
            .collect();
        assert_eq!(
            sockets,
            [
                vec![(0, 1)],
                vec![(0, 2)],
                vec![(0, 10)],
                vec![(0, 16), (2, 0)]
            ]
        );
        assert_eq!(list["archMap"][0]["subArchitectures"], json!([]));
        let missing = rules.iter().find(|r| r["errno"] == "ENOSYS").unwrap();
        assert_eq!(missing["names"], json!(MISSING));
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
