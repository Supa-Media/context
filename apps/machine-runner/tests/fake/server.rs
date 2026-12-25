//! A server (`run --boxes`) with a stand-in podman.

use super::*;

/// Answers as a podman that can make boxes, or fails at everything.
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
esac"#,
        list.display()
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
