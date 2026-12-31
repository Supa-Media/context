use super::*;
use context_connection::{Credential, Owner};
use context_engine::device::Device;
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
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

#[tokio::test]
async fn credential_never_goes_to_an_untrusted_gateway() {
    assert_eq!(
        credential(&SignedIn(AtomicBool::new(true))).await.err(),
        Some(403)
    );
}

#[test]
fn local_notes_answer_only_the_signed_in_accounts_hosted_workspace() {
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
    // On its way here, the cloud having switched perhaps: not yet, which is not the same as somewhere else.
    {
        let held = device.lock().unwrap();
        held.reserve("ws_b").unwrap();
        drop(held.moving("ws_b").unwrap());
        held.ask_arriving("ws_b", true).unwrap();
    }
    assert_eq!(
        ask("ws_b", json!({"op":"list"})),
        json!({"ok":false,"status":503})
    );
    device.lock().unwrap().ask_arriving("ws_b", false).unwrap();
    assert_eq!(ask("ws_b", json!({"op":"list"}))["error"], "not_here");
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
    use crate::reach::OwnLink;

    fn mac(dir: &std::path::Path) -> (OwnLink, Arc<SignedIn>, Arc<Mutex<Device>>) {
        let tokens = Arc::new(SignedIn(AtomicBool::new(true)));
        let device = Arc::new(Mutex::new(Device::new(dir.into())));
        let server = {
            let mut held = device.lock().unwrap();
            held.account(tokens.owner().unwrap().local_partition())
                .unwrap();
            let server = held.reserve("ws_one").unwrap();
            held.host("ws_one", &server, "Example", "example").unwrap();
            server
        };
        let (who, notes) = (tokens.clone(), device.clone());
        let (them, shared) = (tokens.clone(), device.clone());
        let link = OwnLink {
            owner: tokens.owner().unwrap(),
            tokens: tokens.clone(),
            workspace: "ws_one".into(),
            machine: "mac".into(),
            share: "own".into(),
            server,
            computer: "Studio".into(),
            notes: Notes {
                own: Arc::new(move |payload| local_notes(who.as_ref(), &notes, payload)),
                people: Arc::new(move |payload| people_notes(them.as_ref(), &shared, payload)),
            },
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
        assert_eq!(
            hosted(link.tokens.as_ref(), &device),
            [("ws_one".to_owned(), link.server.clone())]
        );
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
        // Typed in with somebody else, as the gateway asks it (`apps/mcp/src/live/localTyping.js`).
        let read = run(json!({"op":"together_read","path":"a.md"})).await;
        assert_eq!(read["data"]["result"]["markdown"], "two");
        let typed = json!({"op":"together_save","id":id,"expected":2,"from":0,"etag":"c2.doc.r1","document":"doc","record":"{}","markdown":"two three"});
        assert_eq!(run(typed).await["status"], 200);
        let read = run(json!({"op":"read","id":id})).await;
        assert_eq!(read["data"]["result"]["together"], "c2.doc.r1");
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
            // Somebody else's command without what it is held to, and the owner's with it.
            json!({"type":"person"}),
            json!({"rules":{"set":{}}}),
        ] {
            assert_eq!(link.answer(&ask(change)).await, None);
        }
        assert!(link.answer(&ask(json!({}))).await.is_some());
        tokens.0.store(false, Ordering::Release);
        assert_eq!(link.answer(&ask(json!({}))).await, None);
        assert!(hosted(tokens.as_ref(), &device).is_empty());
    }

    #[tokio::test]
    async fn somebody_else_gets_only_what_the_owner_shared_and_the_settings_allow() {
        let dir = tempfile::tempdir().unwrap();
        let (link, ..) = mac(dir.path());
        let send = async |change: Value| -> Value {
            serde_json::from_str(&link.answer(&ask(change)).await.unwrap()).unwrap()
        };
        let mut ids = vec![];
        for name in ["open.md", "closed.md"] {
            let command =
                json!({"op":"create","name":name,"kind":"note","private":true,"markdown":name});
            let made = send(json!({"command":command})).await;
            ids.push(made["data"]["result"]["id"].as_str().unwrap().to_owned());
        }
        let as_member = async |rules: Value, command: Value| {
            send(json!({"type":"person","rules":rules,"command":command})).await
        };
        let read = |id: &str| json!({"op":"read","id":id});
        // Settings that name both, before the owner has shared either.
        let rules = json!({"set":{(&ids[0]):[2,"team"],(&ids[1]):[2,"team"]}});
        assert_eq!(as_member(rules.clone(), read(&ids[0])).await["status"], 404);
        let shared = json!({"id":ids[0],"open":true,"team":true,"kept":[]});
        let said = send(json!({"type":"share","command":shared})).await;
        assert_eq!(said["status"], 200);
        let got = as_member(rules.clone(), read(&ids[0])).await;
        assert_eq!(got["data"]["result"]["markdown"], "open.md");
        assert_eq!(as_member(rules.clone(), read(&ids[1])).await["status"], 404);
        let list = as_member(rules, json!({"op":"list"})).await;
        assert_eq!(list["data"]["result"].as_array().unwrap().len(), 1);
        // The owner's commands are not theirs, and the settings are read whole or not at all.
        let none = json!({"set":{}});
        assert_eq!(
            as_member(none, json!({"op":"history","id":ids[0]})).await["status"],
            400
        );
        for bad in [json!({}), json!({"set":{},"owner":true}), json!([])] {
            assert_eq!(as_member(bad, read(&ids[0])).await["status"], 400);
        }
    }
}
