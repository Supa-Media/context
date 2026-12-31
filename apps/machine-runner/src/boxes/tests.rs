//! What a box is started with and what is left of it. `forwarder/tests/boxes.rs` tries the walls in real ones.

use super::*;
use serde_json::json;

pub(crate) fn assign(more: serde_json::Value) -> Assign {
    let mut a = json!({
        "runId": "run_1", "jobId": "turn_a", "part": 1, "tool": "claude", "folder": "@work", "permission": "full",
        "brief": "b", "doneWhen": "", "grant": { "token": "t", "expiresAt": 1, "mcpUrl": "https://x/mcp" },
        "deadline": 60_000, "fromOwner": true, "network": true, "helpers": false, "computerUse": false, "kind": "bot",
        "logins": { "url": "https://x/machines/out", "hosts": ["api.anthropic.com"], "claude": "sign-in" }
    });
    for (name, value) in more.as_object().unwrap() {
        a[name] = value.clone();
    }
    serde_json::from_value(a).unwrap()
}

fn state() -> (tempfile::TempDir, State) {
    let d = tempfile::tempdir().unwrap();
    let s = State::open(Some(d.path().join("state"))).unwrap();
    (d, s)
}

fn opened(state: &State, more: serde_json::Value) -> Boxed {
    let exe = std::env::current_exe().unwrap();
    let a = assign(more);
    // A dropped box keeps its folder until podman has ended it: a moment later, or over ten seconds on a busy machine.
    for _ in 0..1200 {
        if let Some(open) = Boxed::open(state, &a, &exe, 0).unwrap() {
            return open;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    panic!("its folder is still in use");
}

// Threat: "a script from Context runs on somebody's own computer".
#[test]
fn an_environment_is_only_taken_in_a_box() {
    let with = assign(json!({ "environment": { "network": "full", "setup": "echo hi" } }));
    assert!(!turned_away(&with, true));
    assert!(turned_away(&with, false));
    let nearly_none = assign(json!({ "environment": { "network": "full" } }));
    assert!(turned_away(&nearly_none, false));
    assert!(!turned_away(&assign(json!({})), false));
    // Threat: "a run comes without its network rule, and reaches everything".
    assert!(turned_away(&assign(json!({})), true));
}

#[test]
fn a_box_takes_only_its_owners_run_with_its_environments_login() {
    assert!(!refused(&assign(json!({}))));
    assert!(!refused(&assign(json!({ "permission": "read" }))));
    let codex = json!({ "tool": "codex", "logins": { "url": "https://x/machines/out", "hosts": ["api.openai.com"], "codex": "key" } });
    assert!(!refused(&assign(codex)));
    for no in [
        json!({ "fromOwner": false }),
        json!({ "network": false }),
        json!({ "computerUse": true }),
        json!({ "logins": null }),
        json!({ "tool": "codex", "permission": "read", "logins": { "url": "https://x/machines/out", "hosts": ["api.openai.com"], "codex": "key" } }),
        // A login for Claude is no login for Codex.
        json!({ "tool": "codex" }),
    ] {
        assert!(refused(&assign(no.clone())), "{no}");
    }
}

#[test]
fn every_wall_is_in_what_podman_is_told() {
    let (_d, state) = state();
    let long = opened(&state, json!({}));
    let args = long.args(true, &["HTTPS_PROXY"]);
    for wall in [
        "--network=none",
        "--cap-drop=all",
        "--security-opt=no-new-privileges",
        "--user=1000:1000",
        "--read-only",
        "--security-opt=seccomp=",
        "--pull=never",
        "--http-proxy=false",
        "--pid=private",
        "--ipc=private",
        "--memory=6144m",
        "--memory-swap=6144m",
        "--pids-limit=4096",
        "--oom-score-adj=600",
        // Its deadline and a minute.
        "--timeout=120",
    ] {
        assert!(
            args.iter()
                .any(|a| a == wall || wall.ends_with("seccomp=") && a.starts_with(wall)),
            "{wall}"
        );
    }
    // Nothing here turns one off again, and no value of the run's is an argument.
    for never in [
        "privileged",
        "unconfined",
        "cap-add",
        "--device",
        "=host",
        "HTTPS_PROXY=",
    ] {
        assert!(!args.iter().any(|a| a.contains(never)), "{never}");
    }
    let mounts: Vec<&String> = args.iter().filter(|a| a.starts_with("--mount")).collect();
    assert_eq!(mounts.len(), 4, "{mounts:?}");
    let quick = opened(&state, json!({ "runId": "run_2", "memoryMb": 2048 }));
    let args = quick.args(false, &[]);
    assert!(args.contains(&"--memory=2048m".to_string()));
    assert!(args.contains(&"--oom-score-adj=300".to_string()));
    assert!(!args.contains(&"--interactive".to_string()));
}

#[test]
fn a_computer_that_can_not_keep_the_walls_is_unfit() {
    assert_eq!(unfit("true v2 true [cpu memory pids]"), None);
    for no in [
        "false v2 true [cpu memory pids]",
        "true v1 true []",
        "true v2 false [cpu memory pids]",
        "true v2 true [cpu pids]",
        "true v2 true [memory]",
        "",
    ] {
        assert!(unfit(no).is_some(), "{no}");
    }
}

#[test]
fn only_the_conversation_is_left_and_only_its_next_box_finds_it() {
    let (_d, state) = state();
    let first = opened(&state, json!({}));
    let home = first.folder.join("home");
    std::fs::create_dir_all(home.join(".claude/projects")).unwrap();
    std::fs::write(home.join(".claude/projects/words"), "said").unwrap();
    std::fs::write(home.join("work/secret"), "x").unwrap();
    // Left as some tools leave them, and a link to where a run has no business.
    let shut = home.join("work/shut");
    std::fs::create_dir(&shut).unwrap();
    std::fs::write(shut.join("f"), "x").unwrap();
    let mode = |p: &Path, m: u32| {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(p, std::fs::Permissions::from_mode(m)).unwrap();
    };
    mode(&shut, 0o500);
    let outside = state.dir.join("outside");
    std::fs::create_dir(&outside).unwrap();
    std::fs::write(outside.join("kept"), "x").unwrap();
    mode(&outside, 0o711);
    std::os::unix::fs::symlink(&outside, home.join(".codex")).unwrap();
    std::os::unix::fs::symlink(&outside, home.join("work/link")).unwrap();
    first.keep("session-1");
    let folder = first.folder.clone();
    only_the_conversation(&folder);
    let left = |dir: &Path| -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into())
            .collect();
        names.sort();
        names
    };
    assert_eq!(left(&folder), ["home"]);
    assert_eq!(left(&folder.join("home")), [".claude"]);
    assert_eq!(left(&outside), ["kept"]);
    use std::os::unix::fs::PermissionsExt;
    let after = std::fs::metadata(&outside).unwrap().permissions().mode();
    assert_eq!(after & 0o777, 0o711);

    // Not while the first box still has it.
    let again = json!({ "runId": "run_2", "resumeSession": "session-1" });
    let exe = std::env::current_exe().unwrap();
    assert!(Boxed::open(&state, &assign(again), &exe, 0)
        .unwrap()
        .is_none());
    drop(first);
    let next = opened(
        &state,
        json!({ "runId": "run_2", "resumeSession": "session-1" }),
    );
    assert_eq!(next.folder, folder);
    assert!(next.folder.join("home/.claude/projects/words").exists());
    // Another run gets a folder of its own, and a conversation that is not here is said to be gone.
    assert_ne!(opened(&state, json!({ "runId": "run_3" })).folder, folder);
    for gone in ["session-2", "../sessions/session-1", ""] {
        let a = assign(json!({ "runId": "run_4", "resumeSession": gone }));
        assert!(
            Boxed::open(&state, &a, &exe, 0).unwrap().is_none(),
            "{gone}"
        );
    }
}

#[test]
fn a_conversation_is_forgotten_a_week_after_its_last_box() {
    let (_d, state) = state();
    for (run, session) in [("run_1", "s-1"), ("run_2", "s-2")] {
        opened(&state, json!({ "runId": run })).keep(session);
    }
    opened(&state, json!({ "runId": "run_3" }));
    let homes = homes(&state);
    let long_ago = SystemTime::now() - Duration::from_secs(60 * 60);
    let age = |path: PathBuf| {
        let f = std::fs::File::open(path).unwrap();
        f.set_modified(long_ago).unwrap();
    };
    age(homes.join("sessions/s-1"));
    // The second one's folder is as old, and its conversation went on since.
    for run in ["run_1", "run_2", "run_3"] {
        age(homes.join(run));
    }
    forget_before(&homes, SystemTime::now() - Duration::from_secs(60));
    assert!(home_of(&state, "s-1").is_none() && !homes.join("run_1").exists());
    assert!(home_of(&state, "s-2").is_some());
    assert!(!homes.join("run_3").exists());
}

// Seen on the first server: podman made it for an account that is only in the box, and half a gigabyte stayed.
#[test]
fn codexs_folder_is_the_runs_own_whatever_tool_it_starts_with() {
    let (_d, state) = state();
    let with = |kind: &str| json!({ "url": "https://x/machines/out", "hosts": ["chatgpt.com"], "claude": "sign-in", "codex": kind });
    for (run, tool, kind, there) in [
        ("run_1", "claude", "sign-in", true),
        ("run_2", "codex", "sign-in", true),
        ("run_3", "claude", "key", false),
    ] {
        let one = opened(
            &state,
            json!({ "runId": run, "tool": tool, "logins": with(kind) }),
        );
        assert_eq!(one.folder.join("home/.codex").is_dir(), there, "{run}");
    }
}

#[test]
fn what_only_podman_may_delete_is_deleted_by_podman() {
    use std::os::unix::fs::PermissionsExt;
    let mode = |p: &Path, m: u32| {
        std::fs::set_permissions(p, std::fs::Permissions::from_mode(m)).unwrap();
    };
    let d = tempfile::tempdir().unwrap();
    // Nothing in a folder nobody may write can be deleted, as nothing of another account's can.
    let shut = d.path().join("shut");
    let folder = shut.join("run_1");
    std::fs::create_dir_all(folder.join("home")).unwrap();
    mode(&shut, 0o500);
    let podman = d.path().join("podman");
    let does = "[ \"$1 $2 $3 $4\" = 'unshare rm -rf --' ] || exit 1\nchmod u+w \"$(dirname \"$5\")\" && rm -rf -- \"$5\"";
    std::fs::write(&podman, format!("#!/bin/sh\n{does}\n")).unwrap();
    mode(&podman, 0o755);
    STAND_IN.with(|s| *s.borrow_mut() = Some(podman));
    assert!(delete(&folder));
    STAND_IN.with(|s| *s.borrow_mut() = None);
    assert!(!folder.exists());
}

// Threat: "a run's files can't be deleted, and its conversation, the only copy, is deleted in their place".
#[test]
fn a_conversation_outlives_a_home_that_can_not_be_deleted() {
    use std::os::unix::fs::PermissionsExt;
    let mode = |p: &Path, m: u32| {
        std::fs::set_permissions(p, std::fs::Permissions::from_mode(m)).unwrap();
    };
    let (d, state) = state();
    let one = opened(&state, json!({ "runId": "run_1" }));
    let folder = one.folder.clone();
    std::fs::create_dir_all(folder.join("home/.claude/projects")).unwrap();
    std::fs::write(folder.join("home/.claude/projects/said"), "hello").unwrap();
    std::fs::write(folder.join("home/work/code"), "x").unwrap();
    one.keep("s-1");
    // The run's folder itself is shut, so `chmod` on what is in it opens nothing: `home` stays whatever is tried.
    // A stand-in for podman says it deleted it, and did not.
    let podman = d.path().join("podman");
    std::fs::write(&podman, "#!/bin/sh\nexit 0\n").unwrap();
    mode(&podman, 0o755);
    STAND_IN.with(|s| *s.borrow_mut() = Some(podman));
    delete(&folder.join("tmp"));
    std::fs::create_dir(folder.join("kept")).unwrap();
    mode(&folder, 0o500);
    if std::fs::create_dir(folder.join("root")).is_ok() {
        // Root may write anywhere, so nothing is ever left for it.
        STAND_IN.with(|s| *s.borrow_mut() = None);
        return;
    }
    let cleared = [
        only_the_conversation(&folder),
        only_the_conversation(&folder),
    ];
    let home_left = folder.join("home").exists();
    let said = std::fs::read_to_string(folder.join("kept/.claude/projects/said"));
    mode(&folder, 0o700);
    STAND_IN.with(|s| *s.borrow_mut() = None);

    assert_eq!(cleared, [false, false]);
    assert!(home_left);
    assert_eq!(said.unwrap(), "hello", "kept through a second try too");
    // Once it can be deleted, the next try finishes the job.
    assert!(only_the_conversation(&folder));
    assert!(!folder.join("home/work").exists());
    assert!(!folder.join("kept").exists());
    assert_eq!(
        std::fs::read_to_string(folder.join("home/.claude/projects/said")).unwrap(),
        "hello"
    );
}

// Seen on the first server: after a restart mid-run, all the run had written stayed for a week.
#[test]
fn a_start_deletes_what_a_run_cut_off_by_a_restart_left() {
    let (_d, state) = state();
    let homes = homes(&state);
    for (run, session) in [("run_1", "s-1"), ("run_2", "s-2"), ("run_3", "s-3")] {
        let one = opened(&state, json!({ "runId": run }));
        std::fs::create_dir_all(one.folder.join("home/.claude/projects")).unwrap();
        std::fs::write(one.folder.join("home/work/code"), "x").unwrap();
        std::fs::write(one.folder.join("tmp/notes"), "x").unwrap();
        one.keep(session);
        if run == "run_2" {
            only_the_conversation(&one.folder);
        }
    }
    let going = opened(&state, json!({ "runId": "run_4", "resumeSession": "s-3" }));
    std::fs::write(going.folder.join("home/work/new"), "x").unwrap();
    let closed = std::fs::metadata(homes.join("run_2")).unwrap();
    // A dropped box's folder stays taken until podman has answered, which can take seconds on a busy computer.
    for _ in 0..1200 {
        finish_closing(&homes);
        if !homes.join("run_1/tmp").exists() {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }

    assert!(!homes.join("run_1/tmp").exists());
    assert!(!homes.join("run_1/home/work").exists());
    let home = home_of(&state, "s-1").expect("its conversation is still found");
    assert!(home.join("home/.claude/projects").is_dir());
    // A closed one keeps its age, and one in use keeps its files.
    let after = std::fs::metadata(homes.join("run_2")).unwrap();
    assert_eq!(after.modified().unwrap(), closed.modified().unwrap());
    assert!(going.folder.join("home/work/new").exists());
    assert!(homes.join("sessions/s-1").is_file());
}

// Threat: "podman can't end an old box, and its files are deleted under it".
#[tokio::test]
async fn nothing_is_deleted_while_an_old_box_may_still_be_there() {
    let (d, state) = state();
    let one = opened(&state, json!({}));
    std::fs::write(one.folder.join("home/work/code"), "x").unwrap();
    let code = one.folder.join("home/work/code");
    let podman = d.path().join("podman");
    STAND_IN.with(|s| *s.borrow_mut() = Some(podman.clone()));
    drop(one);
    for (what, does, stays) in [
        ("no podman at all", None, true),
        ("it fails", Some("exit 1"), true),
        (
            "one is left",
            Some("[ $1 = ps ] && echo 0123abcd; exit 0"),
            true,
        ),
        (
            "one is left after an error",
            Some("[ $1 = ps ] && echo 0123abcd || exit 1"),
            true,
        ),
        ("it can't list them", Some("[ $1 != ps ]"), true),
        ("none is left", Some("exit 0"), false),
    ] {
        if let Some(does) = does {
            use std::os::unix::fs::PermissionsExt;
            std::fs::write(&podman, format!("#!/bin/sh\n{does}\n")).unwrap();
            std::fs::set_permissions(&podman, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        sweep(&state, true).await;
        assert_eq!(code.exists(), stays, "{what}");
    }
    STAND_IN.with(|s| *s.borrow_mut() = None);
}

#[test]
fn a_build_that_keeps_failing_is_tried_less_and_less_often() {
    let minutes = [0, 1, 2, 3, 4, 5, 6, 7, 99].map(|failed| until_next_try(failed).as_secs() / 60);
    assert_eq!(minutes, [1, 1, 2, 4, 8, 16, 32, 60, 60]);
}

// Seen in review: a resume whose delete failed once was told the conversation was gone, for good.
#[tokio::test]
async fn a_resume_that_can_not_clear_says_so_and_tries_again_next_time() {
    use std::os::unix::fs::PermissionsExt;
    let mode = |p: &Path, m: u32| {
        std::fs::set_permissions(p, std::fs::Permissions::from_mode(m)).unwrap();
    };
    let (d, state) = state();
    let one = opened(&state, json!({ "runId": "run_1" }));
    let folder = one.folder.clone();
    std::fs::create_dir_all(folder.join("home/.claude/projects")).unwrap();
    std::fs::write(folder.join("home/.claude/projects/said"), "hello").unwrap();
    one.keep("s-1");
    drop(one);
    let podman = d.path().join("podman");
    std::fs::write(&podman, "#!/bin/sh\nexit 0\n").unwrap();
    mode(&podman, 0o755);
    // Waits for the dropped box to let its folder go.
    while Using::take(&folder).is_none() {
        std::thread::sleep(Duration::from_millis(50));
    }
    STAND_IN.with(|s| *s.borrow_mut() = Some(podman));
    mode(&folder, 0o500);
    if std::fs::create_dir(folder.join("root")).is_ok() {
        // Root may write anywhere, so nothing is ever left for it.
        STAND_IN.with(|s| *s.borrow_mut() = None);
        return;
    }
    let (out, _sent) = tokio::sync::mpsc::channel(8);
    let mut told = vec![];
    for run_id in ["run_3", "run_4"] {
        let a = assign(json!({ "runId": run_id, "resumeSession": "s-1" }));
        let ctx = crate::run::RunContext {
            state: state.clone(),
            allowed_commands: vec![],
            machine_name: "server".into(),
            runner_exe: std::env::current_exe().unwrap(),
            out: out.clone(),
            hidden: vec![],
            logins: None,
            boxes: true,
        };
        let (_input, inputs) = tokio::sync::mpsc::channel(1);
        let (spent, _spent) = tokio::sync::mpsc::channel(1);
        let result = crate::run::run(ctx, a, state.dir.clone(), inputs, spent).await;
        told.push((result.error, result.session));
    }
    mode(&folder, 0o700);
    STAND_IN.with(|s| *s.borrow_mut() = None);

    let failed = (Some(UNCLEARED.to_string()), Some("s-1".to_string()));
    assert_eq!(told, [failed.clone(), failed]);
    let next = opened(&state, json!({ "runId": "run_5", "resumeSession": "s-1" }));
    let said = std::fs::read_to_string(next.folder.join("home/.claude/projects/said"));
    assert_eq!(said.unwrap(), "hello");
}

// A clearing that stopped between setting the conversation aside and putting it back.
#[test]
fn a_conversation_set_aside_is_still_found_and_put_back() {
    let (_d, state) = state();
    let folder = homes(&state).join("run_1");
    std::fs::create_dir_all(folder.join("kept/.claude/projects")).unwrap();
    std::fs::write(folder.join("kept/.claude/projects/said"), "hello").unwrap();
    make_private_dir(&homes(&state).join("sessions")).unwrap();
    std::fs::write(note_of(&state, "s-1").unwrap(), "run_1").unwrap();
    let next = opened(&state, json!({ "runId": "run_2", "resumeSession": "s-1" }));
    let said = std::fs::read_to_string(next.folder.join("home/.claude/projects/said"));
    assert_eq!(said.unwrap(), "hello");
}
