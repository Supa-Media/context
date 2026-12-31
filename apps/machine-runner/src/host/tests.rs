use super::*;
use std::io::{BufRead, BufReader};
use std::process::{Child, ChildStdin, Command, Stdio};

const ID: &str = "ws_moves";
const YES: &str = "adadadadadadadadadadadadadadadadadadadadadadadadadadadadadadadad";

fn ask(op: HostOp) -> Ask {
    Ask {
        ask_id: "ask_1".into(),
        workspace_id: ID.into(),
        op,
        slug: Some("team".into()),
        answer: None,
        action: None,
        to: None,
        approval: None,
    }
}

fn step(action: &str, to: Option<&str>) -> Ask {
    Ask {
        action: Some(action.into()),
        to: to.map(Into::into),
        approval: (action == "step").then(|| YES.into()),
        ..ask(HostOp::Move)
    }
}

/// The gateway's own code on this computer (`apps/mcp/test/hostingServer.mjs`).
struct Gateway {
    node: Child,
    _open: ChildStdin,
    origin: String,
}

impl Gateway {
    fn start(notes: Value) -> Gateway {
        let mut node = Command::new("node")
            .args([
                "--experimental-transform-types",
                "--disable-warning=ExperimentalWarning",
                "--import",
                "./test/tsRegister.mjs",
                "test/hostingServer.mjs",
            ])
            .arg(notes.to_string())
            .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../mcp"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let open = node.stdin.take().unwrap();
        let mut origin = String::new();
        BufReader::new(node.stdout.take().unwrap())
            .read_line(&mut origin)
            .unwrap();
        Gateway {
            node,
            _open: open,
            origin: origin.trim().into(),
        }
    }

    async fn owner(&self, what: &str, body: Value) -> Value {
        let url = format!("{}/test/{what}", self.origin);
        let sent = reqwest::Client::new().post(url).json(&body).send().await;
        sent.unwrap().json().await.unwrap()
    }
}

impl Drop for Gateway {
    fn drop(&mut self) {
        let _ = self.node.kill();
        let _ = self.node.wait();
    }
}

async fn ok(host: &Host, ask: Ask) -> Value {
    let (status, body) = host.run(ask).await;
    assert_eq!(status, 200, "{body}");
    body
}

/// Moves until it is done, as the app does.
async fn go(host: &Host, gateway: &Gateway, to: &str) {
    let plan = ok(host, step("plan", Some(to))).await;
    assert_eq!(plan["ok"], true, "{plan}");
    gateway
        .owner("approve", json!({ "move": to, "approval": YES }))
        .await;
    for _ in 0..50 {
        let said = ok(host, step("step", Some(to))).await;
        assert_eq!(said["ok"], true, "{said}");
        if said["value"]["step"] == "done" {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("never done");
}

fn run_note(host: &Host, command: Value) -> Value {
    let id = json!({ "workspaceId": ID, "command": command });
    let inner = &host.0;
    let spaces = inner.spaces.try_lock().unwrap();
    let said = context_device_link::local_notes(spaces[ID].connection.as_ref(), &inner.device, id);
    assert_eq!(said["ok"], true, "{said}");
    said["value"].clone()
}

/// Needs node and an installed `apps/mcp`: `cargo test real_gateway -- --ignored`.
#[tokio::test]
#[ignore]
async fn a_workspace_goes_to_a_server_and_back_through_the_real_gateway() {
    let gateway =
        Gateway::start(json!({ "projects/a.md": "# A\n", "projects/deep/b.md": "# B\n" }));
    std::env::set_var("CONTEXT_TEST_GATEWAY", &gateway.origin);
    let _ = rustls::crypto::ring::default_provider().install_default();
    let dir = tempfile::tempdir().unwrap();
    let state = State::open(Some(dir.path().join("state"))).unwrap();
    let endpoint = format!("{}/mcp", gateway.origin);
    let host = Host::open(&state, &endpoint, "Server").await.unwrap();

    // Nothing before the owner's yes.
    assert_eq!(host.run(step("plan", Some("mac"))).await.0, 401);
    let away = ok(&host, step("status", None)).await;
    assert_eq!(away["value"]["here"], false);

    // A yes that gives more than was asked for is handed back.
    let begun = ok(&host, ask(HostOp::Begin)).await;
    let wide = gateway
        .owner("yes", json!({ "request": begun["request"], "scopes": "context:read context:write context:private" }))
        .await;
    let mut finish = ask(HostOp::Finish);
    finish.answer = wide["answer"].as_str().map(Into::into);
    assert_eq!(host.run(finish).await.0, 409);
    assert_eq!(
        gateway.owner("cloud", json!({})).await["grants"][0]["live"],
        false
    );

    let begun = ok(&host, ask(HostOp::Begin)).await;
    let yes = gateway
        .owner("yes", json!({ "request": begun["request"] }))
        .await;
    assert_eq!(yes["asked"], json!({ "scope": SCOPE, "slug": "team" }));
    let mut finish = ask(HostOp::Finish);
    finish.answer = yes["answer"].as_str().map(Into::into);
    // An approval is used once.
    let again = finish.clone();
    assert_eq!(ok(&host, finish).await, json!({ "connected": true }));
    assert_eq!(host.run(again).await.0, 409);
    assert_eq!(
        ok(&host, ask(HostOp::Begin)).await,
        json!({ "connected": true })
    );

    go(&host, &gateway, "mac").await;
    assert!(host.place(ID).await.unwrap().here);
    assert!(still_here(&state).unwrap().contains("1 workspace is"));
    assert_eq!(host.run(ask(HostOp::Leave)).await.0, 409);
    // Asked again after an answer that got lost.
    assert_eq!(
        ok(&host, step("step", Some("mac"))).await["value"]["step"],
        "done"
    );

    // The runner starts again: everything is still here, and still has its access.
    drop(host);
    let host = Host::open(&state, &endpoint, "Server").await.unwrap();
    let there = ok(&host, step("status", None)).await;
    assert_eq!(there["value"]["here"], true, "{there}");
    let top = run_note(&host, json!({ "op": "list" }));
    let projects = top
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["name"] == "projects");
    let made = json!({ "op": "create", "kind": "note", "name": "here.md", "parent": projects.unwrap()["id"], "markdown": "made on the server\n" });
    run_note(&host, made);

    go(&host, &gateway, "cloud").await;
    assert!(still_here(&state).is_none());
    let cloud = gateway.owner("cloud", json!({})).await;
    assert_eq!(
        cloud["notes"],
        json!({ "projects/a.md": "# A\n", "projects/deep/b.md": "# B\n", "projects/here.md": "made on the server\n" })
    );
    assert_eq!(cloud["place"], "cloud");
    // The last answer got lost: asked again, it is as done, and cancelling is nothing.
    assert_eq!(
        ok(&host, step("step", Some("cloud"))).await["value"]["step"],
        "done"
    );
    assert_eq!(ok(&host, step("cancel", None)).await["ok"], true);
    // Its access went with the notes.
    let live = |g: &Value| g["live"] == true;
    assert!(
        !cloud["grants"].as_array().unwrap().iter().any(live),
        "{cloud}"
    );
    assert!(!host.grant(ID).exists());
    assert_eq!(host.run(step("plan", Some("mac"))).await.0, 401);
}

#[test]
fn only_the_apps_own_approval_page_is_a_request() {
    let id = |url: &str| request_id(&url::Url::parse(url).unwrap());
    let long = "r".repeat(20);
    assert_eq!(
        id(&format!("https://app.test/authorize?request_id={long}")),
        Some(long.clone())
    );
    for wrong in [
        format!("https://app.test/elsewhere?request_id={long}"),
        "https://app.test/authorize?request_id=short".into(),
        "https://app.test/authorize?request_id=not/an/id/of/any/request".into(),
        "https://app.test/authorize?error=access_denied".into(),
    ] {
        assert_eq!(id(&wrong), None, "{wrong}");
    }
}

#[test]
fn an_id_never_names_another_file() {
    for wrong in ["", "..", ".hidden", "a/b", "../grants/x"] {
        assert!(!valid(wrong), "{wrong}");
    }
    assert!(valid(ID));
}

#[test]
fn a_long_answer_is_cut_to_what_a_frame_holds() {
    let names: Vec<Value> = (0..5000)
        .map(|i| json!({ "path": format!("projects/{i}/a long name.md") }))
        .collect();
    let text = fitted(json!({ "ok": false, "status": 409, "items": names }));
    assert!(text.len() <= LONGEST);
    let said: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
        (said["status"].as_u64(), said["items"][0]["path"].as_str()),
        (Some(409), Some("projects/0/a long name.md"))
    );
}
