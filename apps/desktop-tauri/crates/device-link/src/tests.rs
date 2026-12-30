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

struct SignedIn(AtomicBool);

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
    let end = tokio::time::timeout(Duration::from_secs(10), link.serve(socket))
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
        link.serve(socket),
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
