//! A server (`run --boxes`) with a stand-in podman.

use super::*;

/// What a box left of its conversation.
fn kept(r: &Rig) -> PathBuf {
    r.state.join("boxes/one/home")
}

/// Answers as a podman that can make boxes, or fails at everything. Told to end every box, it writes down whether the
/// conversations were still there.
fn podman(r: &Rig, works: bool) {
    let list = r.root.join("seccomp.json");
    let rules = json!([{ "names": ["read", "clone", "socket"], "action": "SCMP_ACT_ALLOW" }]);
    let filter = json!({ "defaultAction": "SCMP_ACT_ERRNO", "archMap": [], "syscalls": rules });
    std::fs::write(&list, filter.to_string()).unwrap();
    let answers = format!(
        r#"case "$*" in
  *SECCOMPProfilePath*) echo "{}";;
  *Rootless*) echo "true v2 true [cpu memory pids]";;
  build*) cat > /dev/null;;
  "rm --force --time=0 --all --filter label="*) [ -d "{}" ] && echo ended >> "{}";;
esac"#,
        list.display(),
        kept(r).display(),
        r.root.join("ended").display()
    );
    // The runner hands podman no variable of its own, so what it writes down is named here.
    let asked = r.root.join("fake.podman");
    let body = if works { &answers } else { "exit 125" };
    let file = r.bin.join("podman");
    std::fs::write(
        &file,
        format!("#!/bin/sh\necho asked >> \"{}\"\n{body}\n", asked.display()),
    )
    .unwrap();
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
}

// Threat: "a server that can't make a box takes work all the same".
#[tokio::test(flavor = "multi_thread")]
async fn a_server_is_offline_until_boxes_work() {
    for works in [false, true] {
        let r = rig();
        podman(&r, works);
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        let _runner = runner_command(&r, port, &r.root.join("work"))
            .arg("--boxes")
            .spawn()
            .unwrap();
        if works {
            let (_ws, hello) = accept(&r, &l, &[]).await;
            assert_eq!(hello["facts"]["sizedRuns"], true);
            continue;
        }
        let asked = r.root.join("fake.podman");
        for _ in 0..200 {
            if asked.exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(asked.exists(), "podman was asked");
        let dialled = tokio::time::timeout(Duration::from_secs(5), l.accept()).await;
        assert!(dialled.is_err(), "it went online without a box");
    }
}

// Threat: "a bot's conversations stay on a server that left Context". Its boxes end first, or they'd write them again.
#[tokio::test(flavor = "multi_thread")]
async fn a_server_unpaired_ends_its_boxes_then_deletes_their_conversations() {
    let r = rig();
    podman(&r, true);
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let mut runner = runner_command(&r, port, &r.root.join("work"))
        .arg("--boxes")
        .spawn()
        .unwrap();
    let (mut ws, _) = accept(&r, &l, &[]).await;
    std::fs::create_dir_all(kept(&r)).unwrap();
    // Only what comes after it is asked: boxes nobody holds are ended at the start too.
    let ended = r.root.join("ended");
    assert!(!ended.exists());
    send(&mut ws, json!({ "type": "goodbye", "reason": "revoked" })).await;
    let stopped = tokio::time::timeout(Duration::from_secs(20), runner.wait());
    assert_eq!(stopped.await.unwrap().unwrap().code(), Some(3));
    assert!(ended.exists(), "the boxes were not ended first");
    assert!(!r.state.join("boxes").exists());
}

// What the system service runs in the bots' account, when the pairing ends and on `forget` (`guard::forget_sessions`).
#[test]
fn the_service_ends_a_servers_boxes_and_asks_no_other_computer_for_podman() {
    for server in [true, false] {
        let r = rig();
        podman(&r, true);
        // Twice, as when the worker heard the goodbye itself.
        for _ in 0..2 {
            std::fs::create_dir_all(kept(&r)).unwrap();
            let mut forget = std::process::Command::new(env!("CARGO_BIN_EXE_context-machine"));
            forget
                .arg("--data-dir")
                .arg(&r.state)
                .arg("forget-sessions");
            if server {
                forget.arg("--server");
            }
            assert!(forget.env("PATH", &r.bin).status().unwrap().success());
            assert!(!r.state.join("boxes").exists());
        }
        assert_eq!(r.root.join("ended").exists(), server);
        assert_eq!(r.root.join("fake.podman").exists(), server);
    }
}
