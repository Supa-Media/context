use super::*;

fn held() -> Held {
    Held {
        opened: Opened {
            port: 4321,
            password: "made-up-password".into(),
            ca_pem: "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n".into(),
        },
        closes: Box::new(()),
    }
}

fn logins(claude: Option<LoginKind>, codex: Option<LoginKind>) -> Logins {
    Logins {
        url: "https://mcp.example.com/machines/out".into(),
        hosts: vec!["api.example.com".into()],
        claude,
        codex,
    }
}

fn assign(from_owner: bool, l: Option<Logins>) -> Assign {
    let mut a: Assign = serde_json::from_value(serde_json::json!({
        "runId": "run_1", "jobId": "bot_a", "part": 1, "tool": "claude", "folder": "@work", "permission": "full",
        "brief": "b", "doneWhen": "", "grant": { "token": "t", "expiresAt": 1, "mcpUrl": "https://x/mcp" },
        "deadline": 1, "fromOwner": from_owner, "network": true, "helpers": false, "computerUse": false, "kind": "job"
    }))
    .unwrap();
    a.logins = l;
    a
}

/// What a program started with this environment sees, when the computer has `before` set.
async fn sees(env: &RunEnv, before: &[(&str, &str)]) -> std::collections::HashMap<String, String> {
    let mut cmd = tokio::process::Command::new("/usr/bin/env");
    cmd.env_clear().envs(before.iter().copied());
    env.apply(&mut cmd);
    let out = cmd.output().await.unwrap();
    String::from_utf8(out.stdout)
        .unwrap()
        .lines()
        .filter_map(|l| l.split_once('='))
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

// Threat: "a run on the environment's login spends, or sends to Context, the computer's own".
#[tokio::test]
async fn the_computers_own_login_never_reaches_the_run() {
    let before: Vec<(&str, &str)> = CLAUDES
        .iter()
        .chain(CODEXS)
        .chain(PROXIES)
        .chain(["HTTPS_PROXY", "NO_PROXY"].iter())
        .map(|k| (*k, "the-computers-own"))
        .chain([("PATH", "/usr/bin")])
        .collect();
    let d = tempfile::tempdir().unwrap();
    let both = logins(Some(LoginKind::SignIn), Some(LoginKind::Key));
    let env = RunEnv::new(held(), &both, d.path(), Some(&d.path().join("kept")), None)
        .await
        .unwrap();
    let got = sees(&env, &before).await;
    assert!(!got.values().any(|v| v == "the-computers-own"), "{got:?}");
    assert_eq!(got["CLAUDE_CODE_OAUTH_TOKEN"], MADE_UP);
    assert!(!got.contains_key("ANTHROPIC_API_KEY"));
    assert_eq!(got["CODEX_API_KEY"], MADE_UP);
    assert_eq!(
        got["HTTPS_PROXY"],
        "http://run:made-up-password@127.0.0.1:4321"
    );
    assert_eq!(got["PATH"], "/usr/bin");

    let key = run_env(held(), &logins(Some(LoginKind::Key), None), PathBuf::new());
    let got = sees(&key, &before).await;
    assert_eq!(got["ANTHROPIC_API_KEY"], MADE_UP);
    assert!(!got.contains_key("CLAUDE_CODE_OAUTH_TOKEN"));
}

// Threat: "a push goes out on the GitHub this computer is signed in to".
#[tokio::test]
async fn the_computers_own_github_is_left_out_where_the_environment_brings_one() {
    let mut l = logins(None, None);
    let before: Vec<(&str, &str)> = GITHUBS
        .iter()
        .chain(&["GH_TOKEN", "GIT_CONFIG_GLOBAL", "GIT_SSH_COMMAND"])
        .map(|k| (*k, "the-computers-own"))
        .collect();
    let got = sees(&run_env(held(), &l, PathBuf::new()), &before).await;
    assert_eq!(got["GH_TOKEN"], "the-computers-own", "it was not asked for");
    l.hosts.push("github.com".into());
    let got = sees(&run_env(held(), &l, PathBuf::new()), &before).await;
    assert!(!got.values().any(|v| v == "the-computers-own"), "{got:?}");
    assert_eq!(got["GH_TOKEN"], MADE_UP);
}

// Seen in review: with the person's settings left out, `git commit` had no name to sign with and stopped.
#[cfg(unix)]
#[tokio::test]
async fn a_run_that_brings_github_commits_as_the_bot_never_as_the_person() {
    let d = tempfile::tempdir().unwrap();
    let home = d.path().join("home");
    std::fs::create_dir(&home).unwrap();
    let mine = "[user]\n\tname = A Person\n\temail = person@example.com\n";
    std::fs::write(home.join(".gitconfig"), mine).unwrap();
    let mut l = logins(None, None);
    l.hosts.push("github.com".into());
    let env = run_env(held(), &l, PathBuf::new());
    let repo = d.path().join("repo");
    std::fs::create_dir(&repo).unwrap();
    let signed = |script: &str| {
        let mut cmd = tokio::process::Command::new("/bin/sh");
        cmd.env_clear()
            .env("PATH", std::env::var_os("PATH").unwrap())
            .env("HOME", &home)
            .current_dir(&repo);
        for name in ["GIT_AUTHOR_NAME", "GIT_COMMITTER_NAME"] {
            cmd.env(name, "A Person");
        }
        for name in ["GIT_AUTHOR_EMAIL", "GIT_COMMITTER_EMAIL"] {
            cmd.env(name, "person@example.com");
        }
        env.apply(&mut cmd);
        cmd.arg("-ec").arg(format!(
            "{script}\ngit log -1 --format='%an <%ae>, %cn <%ce>'"
        ));
        async move {
            let out = cmd.output().await.unwrap();
            let why = String::from_utf8_lossy(&out.stderr).into_owned();
            assert!(out.status.success(), "{why}");
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        }
    };
    let bot = "Context bot <bot@context-machine.invalid>";
    let got = signed("git init -q .\ngit commit -q --allow-empty -m one").await;
    assert_eq!(got, format!("{bot}, {bot}"));
    // The name a bot is told to use still wins.
    let own = "git -c user.name=Own -c user.email=own@example.com commit -q --allow-empty -m two";
    let got = signed(own).await;
    assert_eq!(got, "Own <own@example.com>, Own <own@example.com>");
}

// Threat: "a run on the environment's ChatGPT sign-in uses, or changes, the one this computer has".
#[tokio::test]
async fn codex_on_a_sign_in_has_a_made_up_home_that_goes_with_the_run() {
    let d = tempfile::tempdir().unwrap();
    let env = RunEnv::new(
        held(),
        &logins(None, Some(LoginKind::SignIn)),
        d.path(),
        Some(&d.path().join("kept")),
        None,
    )
    .await
    .unwrap();
    let before = CODEXS.iter().chain(&["CODEX_HOME"]);
    let before: Vec<(&str, &str)> = before.map(|k| (*k, "the-computers-own")).collect();
    let got = sees(&env, &before).await;
    assert!(!got.values().any(|v| v == "the-computers-own"), "{got:?}");
    for key in ["CODEX_API_KEY", "OPENAI_API_KEY"] {
        assert!(!got.contains_key(key), "a key would go before the sign-in");
    }
    let home = d.path().join("codex");
    assert_eq!(got["CODEX_HOME"], home.display().to_string());
    let auth = std::fs::read_to_string(home.join("auth.json")).unwrap();
    let auth: Value = serde_json::from_str(&auth).unwrap();
    assert_eq!(auth["tokens"]["account_id"], MADE_UP);
    crate::state::check_private(&home.join("auth.json")).unwrap();
    std::fs::write(home.join("sessions/one.jsonl"), "{}").unwrap();
    std::fs::write(home.join("history.jsonl"), "{}").unwrap();
    drop(env);
    assert!(!home.exists());
    // Its sessions are all that is kept.
    let mut kept = vec![];
    for folder in std::fs::read_dir(d.path().join("kept")).unwrap() {
        for file in std::fs::read_dir(folder.unwrap().path()).unwrap() {
            kept.push(file.unwrap().file_name().into_string().unwrap());
        }
    }
    kept.sort();
    assert_eq!(kept, [".used", "one.jsonl"]);
}

#[tokio::test]
async fn the_certificates_keep_the_computers_own_and_go_with_the_run() {
    let d = tempfile::tempdir().unwrap();
    let env = RunEnv::new(
        held(),
        &logins(None, None),
        d.path(),
        Some(&d.path().join("kept")),
        None,
    )
    .await
    .unwrap();
    let file = d.path().join("certificates.pem");
    let pem = std::fs::read_to_string(&file).unwrap();
    assert!(pem.starts_with(&held().opened.ca_pem));
    assert!(
        pem.matches("BEGIN CERTIFICATE").count() > 10,
        "a website that is not the run's must still be trusted"
    );
    drop(env);
    assert!(!file.exists());
}

// Threat: "a bot that is not the owner's runs here on a login".
#[test]
fn only_the_owners_own_run_may_use_a_login_here() {
    let l = || Some(logins(Some(LoginKind::SignIn), None));
    let source: Source = Arc::new(|_| Box::pin(async { Ok(held()) }));
    assert!(!refused(&assign(true, l()), Some(&source)));
    assert!(refused(&assign(false, l()), Some(&source)));
    assert!(!refused(&assign(false, None), Some(&source)));
}

// Without the system service nothing asks a keeper, so nothing opens a forwarder.
#[test]
fn no_login_can_be_used_without_a_keeper() {
    assert!(source().is_none());
    let l = Some(logins(Some(LoginKind::SignIn), None));
    assert!(refused(&assign(true, l), source().as_ref()));
}

#[test]
fn the_assignment_reads_as_written_down() {
    let v = serde_json::json!({
        "url": "https://mcp.context.lc/machines/out",
        "hosts": ["api.anthropic.com", "api.example.com"],
        "claude": "sign-in"
    });
    let l: Logins = serde_json::from_value(v.clone()).unwrap();
    assert_eq!(l.claude, Some(LoginKind::SignIn));
    assert_eq!(serde_json::to_value(l).unwrap(), v);
}

#[cfg(unix)]
/// Runs a stand-in Claude Code on the environment's logins, with a real forwarder, and says how it ended and
/// whether the forwarder was open during the run and after it.
async fn driven(
    script: &str,
    wall_ms: u64,
    cancel: bool,
) -> (crate::protocol::Outcome, bool, bool) {
    use crate::drive::{drive, Driver, Start};
    use std::os::unix::fs::PermissionsExt;
    let d = tempfile::tempdir().unwrap();
    let exe = d.path().join("claude");
    std::fs::write(
        &exe,
        format!("#!/bin/bash\necho \"$HTTPS_PROXY\" > proxy\n{script}\n"),
    )
    .unwrap();
    std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
    let forwarder = crate::forwarder::open(crate::forwarder::Spec {
        machine_id: "m_test".into(),
        machine_grant: "cmg_made-up".into(),
        endpoint: "https://mcp.example.com".into(),
        run_id: "run_1".into(),
        run_token: "made-up".into(),
        url: "https://mcp.example.com/machines/out".into(),
        hosts: vec!["api.example.com".into()],
        only: None,
        ends_at_ms: u64::MAX / 1_000_000,
        server: false,
        sign: Arc::new(|_| [0; 64]),
    })
    .await
    .unwrap();
    let opened = forwarder.opened().clone();
    let held = Held {
        opened: opened.clone(),
        closes: Box::new(forwarder),
    };
    let reach = || async {
        tokio::net::TcpStream::connect(("127.0.0.1", opened.port))
            .await
            .is_ok()
    };
    let l = logins(Some(LoginKind::SignIn), None);
    let env = RunEnv::new(held, &l, d.path(), Some(&d.path().join("kept")), None)
        .await
        .unwrap();
    let mut a = assign(true, Some(l));
    a.deadline = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
        + wall_ms;
    let state = crate::state::State::open(Some(d.path().join("state"))).unwrap();
    let (tx, mut rx) = tokio::sync::mpsc::channel(8);
    let (out, _out) = tokio::sync::mpsc::channel(64);
    let (spent, _spent) = tokio::sync::mpsc::channel(64);
    let mut record = crate::run::RunRecord::default();
    let start = Start {
        driver: Driver::Claude {
            exe,
            args: vec![],
            cwd: d.path().to_path_buf(),
            env: None,
            first: "hello".into(),
        },
        logins: Some(env),
        boxed: None,
    };
    let watch = async {
        let file = d.path().join("proxy");
        while std::fs::read_to_string(&file)
            .unwrap_or_default()
            .is_empty()
        {
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        let proxy = std::fs::read_to_string(&file).unwrap();
        assert_eq!(
            proxy.trim(),
            format!("http://run:{}@127.0.0.1:{}", opened.password, opened.port)
        );
        let during = reach().await;
        if cancel {
            tx.send(crate::run::RunInput::Cancel).await.unwrap();
        }
        during
    };
    let (ended, during) = tokio::join!(
        drive(start, &a, &mut rx, &out, &mut record, &state, spent),
        watch
    );
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    (ended.outcome, during, reach().await)
}

// Threat: "something the run started outlives it and goes on using the login".
#[cfg(unix)]
#[tokio::test]
async fn the_forwarder_closes_however_the_run_ends() {
    use crate::protocol::Outcome;
    let answer =
        r#"sleep 3; echo '{"type":"result","subtype":"success","is_error":false,"result":"done"}'"#;
    let (finished, crashed, cancelled, late) = tokio::join!(
        driven(answer, 30_000, false),
        driven("sleep 3; kill -9 $$", 30_000, false),
        driven("sleep 60", 30_000, true),
        driven("sleep 60", 4_000, false),
    );
    assert_eq!(finished, (Outcome::Finished, true, false));
    assert_eq!(crashed, (Outcome::Failed, true, false));
    assert_eq!(cancelled, (Outcome::Cancelled, true, false));
    assert_eq!(late, (Outcome::Limit, true, false));
}

// The password is a secret for as long as the run goes: in the run's environment, and in no file.
#[tokio::test]
async fn no_password_is_written_down() {
    let d = tempfile::tempdir().unwrap();
    let both = logins(Some(LoginKind::SignIn), Some(LoginKind::Key));
    let _env = RunEnv::new(held(), &both, d.path(), Some(&d.path().join("kept")), None)
        .await
        .unwrap();
    for file in std::fs::read_dir(d.path()).unwrap().flatten() {
        let text = std::fs::read_to_string(file.path()).unwrap();
        assert!(!text.contains(&held().opened.password));
    }
}

#[test]
fn the_computers_own_git_settings_are_added_to() {
    let key = "credential.http://127.0.0.1:9.helper";
    let names = |already| {
        let set = gits(vec![(key.into(), String::new())], already);
        let lines = set.into_iter().map(|(k, v)| format!("{k}={v}"));
        lines.collect::<Vec<_>>()
    };
    assert_eq!(
        names(None)[..2],
        [
            "GIT_CONFIG_COUNT=1".to_string(),
            format!("GIT_CONFIG_KEY_0={key}")
        ]
    );
    assert_eq!(
        names(Some("2")),
        [
            "GIT_CONFIG_COUNT=3".to_string(),
            format!("GIT_CONFIG_KEY_2={key}"),
            "GIT_CONFIG_VALUE_2=".into()
        ]
    );
}

#[test]
fn a_folder_whose_settings_name_a_proxy_is_told_apart() {
    let d = tempfile::tempdir().unwrap();
    let has = |name: &str, text: &str| {
        let dir = d.path().join(".claude");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(name), text).unwrap();
        names_a_proxy(d.path())
    };
    assert!(!names_a_proxy(d.path()));
    assert!(has(
        "settings.json",
        r#"{"env":{"HTTPS_PROXY":"http://x:1"}}"#
    ));
    assert!(has("settings.local.json", r#"{"env":{"https_proxy":""}}"#));
    for text in ["", "not json", "[]", r#"{"env":{"OTHER":"1"}}"#] {
        assert!(!has("settings.json", text), "{text}");
    }
}
