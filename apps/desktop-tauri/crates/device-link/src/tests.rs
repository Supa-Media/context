use super::*;
use context_engine::{Command, Role};
use futures_util::{SinkExt, StreamExt};
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::net::TcpListener;
use tokio_tungstenite::{
    accept_hdr_async,
    tungstenite::{
        handshake::server::{Request, Response},
        Message,
    },
};

pub(super) struct SignedIn(pub(super) AtomicBool);

#[async_trait::async_trait]
impl TokenSource for SignedIn {
    fn base_url(&self) -> Option<String> {
        Some("http://127.0.0.1".into())
    }
    fn scope(&self) -> Option<String> {
        Some("context:write context:private".into())
    }
    async fn token(&self) -> Option<String> {
        Some("synthetic".into())
    }
    async fn credential(&self) -> Option<Credential> {
        Some(Credential {
            base_url: self.base_url()?,
            scope: self.scope()?,
            token: self.token().await?,
            owner: self.owner()?,
        })
    }
    fn owner(&self) -> Option<Owner> {
        self.0
            .load(Ordering::Acquire)
            .then(|| Owner::new("test", "client", Some("one")))
    }
    async fn refused(&self, _: &str) {}
}

fn fixture(dir: &std::path::Path) -> (Engine, Link, Arc<SignedIn>) {
    let mut local = Engine::open(dir).unwrap();
    for name in ["Allowed.md", "Secret.md"] {
        local
            .execute(
                Role::Owner,
                Command::Create {
                    parent: None,
                    kind: "note".into(),
                    name: name.into(),
                    markdown: Some("test".into()),
                    private: true,
                },
            )
            .unwrap();
    }
    let rows = local
        .execute(Role::Owner, Command::List { parent: None })
        .unwrap();
    let roots = [rows[0]["id"].as_str().unwrap().to_owned()].into();
    let (host, consent) =
        Host::selected(Engine::open_read_only(dir).unwrap(), "mac", "team", roots).unwrap();
    let grant = consent.approve("reader").unwrap();
    let tokens = Arc::new(SignedIn(AtomicBool::new(true)));
    let link = Link {
        owner: tokens.owner().unwrap(),
        tokens: tokens.clone(),
        machine: "mac".into(),
        workspace: "team".into(),
        reader: "reader".into(),
        share: "session".into(),
        owner_at: 1,
        reader_at: 1,
        editable: false,
        mcp: false,
        grant,
        host: Arc::new(Mutex::new(host)),
        status: Arc::new(Mutex::new("connecting")),
        consent,
    };
    (local, link, tokens)
}

#[tokio::test]
async fn credential_never_goes_to_an_untrusted_gateway() {
    assert_eq!(
        credential(&SignedIn(AtomicBool::new(true))).await.err(),
        Some(403)
    );
}

#[tokio::test]
async fn a_live_socket_reads_only_selected_items_then_ends_on_signout() {
    let dir = tempfile::tempdir().unwrap();
    let (mut local, link, tokens) = fixture(dir.path());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let gateway = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        #[allow(clippy::result_large_err)]
        let mut ws = accept_hdr_async(stream, |req: &Request, res: Response| {
            assert_eq!(req.uri().path(), "/device-workspace/socket");
            assert_eq!(req.headers()["authorization"], "Bearer synthetic");
            assert_eq!(req.headers()["x-workspace-id"], "team");
            assert_eq!(req.headers()["x-reader-id"], "reader");
            assert_eq!(req.headers()["x-share-id"], "session");
            assert_eq!(req.headers()["x-device-id"], "mac");
            assert_eq!(req.headers()["x-device-owner-at"], "1");
            assert_eq!(req.headers()["x-device-reader-at"], "1");
            Ok(res)
        })
        .await
        .unwrap();
        ws.send(Message::Text(
            json!({"type":"ready","share":"session"}).to_string(),
        ))
        .await
        .unwrap();
        let mut ask = json!({"type":"read","workspace":"team","share":"session","machine":"mac","actor":"reader","command":{"op":"list"},"id":"r1"});
        for (actor, code) in [("reader", 200), ("other", 403)] {
            ask["actor"] = json!(actor);
            ws.send(Message::Text(ask.to_string())).await.unwrap();
            loop {
                let msg = ws.next().await.unwrap().unwrap().into_text().unwrap();
                if msg == "device:ping" {
                    ws.send(Message::Text("device:pong".into())).await.unwrap();
                    continue;
                }
                let answer: Value = serde_json::from_str(&msg).unwrap();
                assert_eq!(answer["status"], code);
                assert_eq!(answer["id"], "r1");
                if code == 200 {
                    assert_eq!(answer["data"]["result"][0]["name"], "Allowed.md");
                    assert_eq!(answer["data"]["result"].as_array().unwrap().len(), 1);
                }
                break;
            }
        }
        tokens.0.store(false, Ordering::Release);
        ask["actor"] = json!("reader");
        ws.send(Message::Text(ask.to_string())).await.unwrap();
        let _ = ws.next().await;
    });
    let socket = Dialler::default()
        .workspace(&gateway, "synthetic", link.route())
        .await
        .unwrap();
    let end = tokio::time::timeout(Duration::from_secs(10), wire::serve(&link, socket))
        .await
        .unwrap();
    assert!(matches!(end, wire::End::Stop));
    server.await.unwrap();
    assert_eq!(
        local
            .execute(Role::Owner, Command::List { parent: None })
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

/// Requires the JS packages installed by pnpm in the monorepo.
#[tokio::test]
#[ignore = "run explicitly with the web client dependencies installed"]
async fn gateway_to_mac_and_back() {
    use std::{
        io::BufRead,
        process::{Command, Stdio},
    };
    let mut child = Command::new("node")
        .args(["--experimental-strip-types", "src/reader.mjs"])
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let port = std::io::BufReader::new(child.stdout.take().unwrap())
        .lines()
        .next()
        .unwrap()
        .unwrap()
        .parse::<u16>()
        .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let (_, mut link, _) = fixture(&dir.path().join("link"));
    let mut device = context_engine::device::Device::new(dir.path().join("catalog"));
    let workspace = device.create("Disposable", None).unwrap();
    let note = device
        .execute(
            &workspace,
            json!({"op":"create", "name":"Allowed.md",
        "kind":"note","private":true,"markdown":"test"}),
        )
        .unwrap();
    let folder = device
        .execute(
            &workspace,
            json!({"op":"create","name":"Projects",
        "kind":"folder","private":true}),
        )
        .unwrap();
    link.workspace = "ws_team".to_string();
    link.editable = true;
    link.mcp = true;
    let (host, consent) = Host::editable(
        device.writer(&workspace).unwrap(),
        &link.machine,
        &link.workspace,
        [
            note["id"].as_str().unwrap().to_owned(),
            folder["id"].as_str().unwrap().to_owned(),
        ]
        .into(),
    )
    .unwrap();
    link.grant = consent.approve(&link.reader).unwrap();
    link.consent = consent;
    link.host = Arc::new(Mutex::new(host));
    let socket = Dialler::default()
        .workspace(
            &format!("http://127.0.0.1:{port}"),
            "synthetic",
            link.route(),
        )
        .await
        .unwrap();
    let interactive = std::env::var("CONTEXT_DEVICE_DEMO").as_deref() == Ok("1");
    let end = tokio::time::timeout(
        Duration::from_secs(if interactive { 720 } else { 65 }),
        wire::serve(&link, socket),
    )
    .await
    .unwrap();
    assert!(child.wait().unwrap().success());
    assert!(matches!(end, wire::End::Stop));
    if interactive {
        return;
    }
    let read = json!({"op":"read","id":note["id"]});
    let final_note = device.execute(&workspace, read.clone()).unwrap();
    let stale = device.execute(
        &workspace,
        json!({"op":"save","id":note["id"],"expected":1,"markdown":"old draft"}),
    );
    assert!(matches!(stale, Err(context_engine::Error::Conflict(_))));
    drop(link);
    drop(device);
    let mut restarted = context_engine::device::Device::new(dir.path().join("catalog"));
    assert_eq!(restarted.execute(&workspace, read).unwrap(), final_note);
    restarted
        .execute(
            &workspace,
            json!({"op":"save","id":note["id"],"expected":3,"markdown":"local offline"}),
        )
        .unwrap();
    assert_eq!(final_note["markdown"], "Saved over MCP");
    assert_eq!(final_note["node"]["version"], 3);
}

#[test]
fn closing_window_during_a_local_write_cancels_queued_approval() {
    let dir = tempfile::tempdir().unwrap();
    let (mut local, _, tokens) = fixture(dir.path());
    let rows = local
        .execute(Role::Owner, Command::List { parent: None })
        .unwrap();
    let selection=serde_json::from_value(json!({"id":"example","workspace":"team","reader":"reader","roots":[rows[0]["id"]],"editable":true})).unwrap();
    let audience: Arc<Audience> = Arc::new(serde_json::from_value(json!({"workspaces":[{"id":"team","name":"team","ownerAt":1,"readers":[{"id":"reader","readerAt":1,"name":"reader","editable":true}]}]})).unwrap());
    let shares = Arc::new(Shares::default());
    *shares.1.lock().unwrap() = Some((tokens.owner().unwrap(), audience.clone()));
    let engine = Arc::new(Mutex::new(local));
    let writer = engine.lock().unwrap();
    let task = std::thread::spawn({
        let shares = shares.clone();
        let engine = engine.clone();
        move || shares.start(tokens, engine, selection)
    });
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    while Arc::strong_count(&audience) < 3 {
        assert!(std::time::Instant::now() < deadline);
        std::thread::yield_now();
    }
    shares.clear();
    drop(writer);
    assert_eq!(task.join().unwrap(), Err(403));
    assert_eq!(shares.status("example")["state"], "off");
}

#[test]
fn local_notes_answer_only_the_signed_in_accounts_hosted_workspace() {
    use context_engine::device::Device;
    let dir = tempfile::tempdir().unwrap();
    let tokens = SignedIn(AtomicBool::new(true));
    let partition = tokens
        .owner()
        .unwrap()
        .local_partition()
        .unwrap()
        .to_owned();
    let mut device = Device::new(dir.path().into());
    let only_here = device.create("Only here", None).unwrap();
    device.account(Some(&partition)).unwrap();
    let server = device.reserve("ws_a").unwrap();
    device.host("ws_a", &server, "Team", "team").unwrap();
    let device = Mutex::new(device);
    let ask = |id: &str, command: Value| {
        local_notes(
            &tokens,
            &device,
            json!({"workspaceId":id,"command":command}),
        )
    };
    let create = json!({"op":"create","kind":"note","name":"A.md","private":true,"markdown":"hi"});
    let made = ask("ws_a", create.clone());
    assert_eq!(made["ok"], true);
    assert_eq!(ask("ws_a", create)["status"], 409);
    assert_eq!(
        ask("ws_a", json!({"op":"list"}))["value"][0]["name"],
        "A.md"
    );
    assert_eq!(ask("ws_a", json!({"op":"read","id":"gone"}))["status"], 404);
    assert_eq!(ask("ws_a", json!({"op":"reindex"}))["status"], 403);
    for id in [only_here.as_str(), "ws_b", "../ws_a"] {
        assert_ne!(ask(id, json!({"op":"list"}))["ok"], true);
    }
    // Another of the owner's Macs holds it: said apart from a note or a folder that is gone.
    assert_eq!(
        ask("ws_b", json!({"op":"list"})),
        json!({"ok":false,"status":404,"error":"not_here"})
    );
    for (id, command) in [
        ("ws_a", json!({"op":"read","id":"gone"})),
        ("ws_a", json!({"op":"reindex"})),
        (only_here.as_str(), json!({"op":"list"})),
    ] {
        assert!(ask(id, command).get("error").is_none());
    }
    let extra = json!({"workspaceId":"ws_a","command":{"op":"list"},"owner":"b"});
    assert_eq!(local_notes(&tokens, &device, extra)["status"], 400);
    let large = json!({"op":"query","text":"a".repeat(4 * 1024 * 1024)});
    assert_eq!(ask("ws_a", large)["status"], 413);
    tokens.0.store(false, Ordering::Release);
    assert_eq!(ask("ws_a", json!({"op":"list"}))["status"], 401);
}

mod own {
    use super::*;
    use crate::reach::{hosted, OwnLink};
    use crate::wire::Side;
    use context_engine::device::Device;

    fn mac(dir: &std::path::Path) -> (OwnLink, Arc<SignedIn>, Arc<Mutex<Device>>) {
        let tokens = Arc::new(SignedIn(AtomicBool::new(true)));
        let device = Arc::new(Mutex::new(Device::new(dir.into())));
        {
            let mut held = device.lock().unwrap();
            held.account(tokens.owner().unwrap().local_partition())
                .unwrap();
            let server = held.reserve("ws_one").unwrap();
            held.host("ws_one", &server, "Example", "example").unwrap();
        }
        let (who, notes) = (tokens.clone(), device.clone());
        let link = OwnLink {
            owner: tokens.owner().unwrap(),
            tokens: tokens.clone(),
            workspace: "ws_one".into(),
            machine: "mac".into(),
            share: "own".into(),
            computer: "Studio".into(),
            notes: Arc::new(move |payload| local_notes(who.as_ref(), &notes, payload)),
            status: Mutex::new("connecting"),
        };
        (link, tokens, device)
    }
    fn ask(change: Value) -> String {
        let mut ask = json!({"type":"own","id":"r1","actor":"me","machine":"mac","workspace":"ws_one","share":"own","command":{"op":"list"}});
        for (key, value) in change.as_object().unwrap() {
            ask[key] = value.clone();
        }
        ask.to_string()
    }

    #[tokio::test]
    async fn the_owner_reads_and_writes_their_hosted_workspace_over_their_own_connection() {
        let dir = tempfile::tempdir().unwrap();
        let (link, _, device) = mac(dir.path());
        assert_eq!(hosted(link.tokens.as_ref(), &device), ["ws_one"]);
        let run = async |command: Value| -> Value {
            serde_json::from_str(&link.answer(&ask(json!({"command":command}))).await.unwrap())
                .unwrap()
        };
        let made =
            run(json!({"op":"create","name":"a.md","kind":"note","private":true,"markdown":"one"}))
                .await;
        let id = made["data"]["result"]["id"].clone();
        let found = run(json!({"op":"find","path":"a.md"})).await;
        assert_eq!(found["data"]["result"]["id"], id);
        let save = json!({"op":"save","id":id,"expected":1,"markdown":"two"});
        assert_eq!(run(save.clone()).await["status"], 200);
        assert_eq!(run(save).await["status"], 409);
        // Nothing outside the console's own list of commands.
        assert_eq!(run(json!({"op":"reindex"})).await["status"], 403);
    }

    #[tokio::test]
    async fn a_connection_answers_only_its_own_workspace_and_only_while_signed_in() {
        let dir = tempfile::tempdir().unwrap();
        let (link, tokens, device) = mac(dir.path());
        for change in [
            json!({"type":"read"}),
            json!({"workspace":"ws_two"}),
            json!({"machine":"other"}),
            json!({"share":"other"}),
            json!({"path":"/etc"}),
        ] {
            assert_eq!(link.answer(&ask(change)).await, None);
        }
        assert!(link.answer(&ask(json!({}))).await.is_some());
        tokens.0.store(false, Ordering::Release);
        assert_eq!(link.answer(&ask(json!({}))).await, None);
        assert!(hosted(tokens.as_ref(), &device).is_empty());
    }
}
