//! The whole flow against a pretend gateway on loopback.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use context_connection::*;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[derive(Default)]
struct Gateway {
    /// What the token endpoint says next: status and body.
    token: Mutex<(u16, Value)>,
    token_calls: AtomicUsize,
    last_form: Mutex<String>,
    issuer: Mutex<Option<String>>,
}

async fn start(gateway: Arc<Gateway>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let own = base.clone();
    tokio::spawn(async move {
        loop {
            let (mut stream, _) = listener.accept().await.unwrap();
            let (gateway, base) = (gateway.clone(), own.clone());
            tokio::spawn(async move {
                let mut raw = vec![0; 16384];
                let mut length = 0;
                loop {
                    length += stream.read(&mut raw[length..]).await.unwrap();
                    let text = String::from_utf8_lossy(&raw[..length]).into_owned();
                    let Some((head, body)) = text.split_once("\r\n\r\n") else {
                        continue;
                    };
                    let want: usize = head
                        .lines()
                        .find_map(|l| {
                            l.to_lowercase()
                                .strip_prefix("content-length: ")
                                .map(|n| n.parse().unwrap())
                        })
                        .unwrap_or(0);
                    if body.len() < want {
                        continue;
                    }
                    let path = head.split(' ').nth(1).unwrap().to_owned();
                    let (status, answer) = gateway.answer(&path, body, &base);
                    let answer = answer.to_string();
                    let reply = format!(
                        "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nLocation: /elsewhere\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}",
                        answer.len()
                    );
                    stream.write_all(reply.as_bytes()).await.unwrap();
                    return;
                }
            });
        }
    });
    base
}

impl Gateway {
    fn answer(&self, path: &str, body: &str, base: &str) -> (u16, Value) {
        match path {
            "/.well-known/oauth-protected-resource/mcp" => {
                let issuer = self.issuer.lock().unwrap().clone();
                (
                    200,
                    json!({ "resource": format!("{base}/mcp"), "authorization_servers": [issuer.unwrap_or(base.to_owned())] }),
                )
            }
            "/.well-known/oauth-authorization-server" => (
                200,
                json!({ "authorization_endpoint": format!("{base}/authorize"), "token_endpoint": format!("{base}/token"), "registration_endpoint": format!("{base}/register") }),
            ),
            "/register" => (201, json!({ "client_id": "client-1" })),
            "/token" => {
                self.token_calls.fetch_add(1, Ordering::SeqCst);
                *self.last_form.lock().unwrap() = body.to_owned();
                self.token.lock().unwrap().clone()
            }
            _ => (404, json!({})),
        }
    }
}

fn granted(token: &str) -> (u16, Value) {
    (
        200,
        json!({ "access_token": token, "refresh_token": format!("{token}-refresh"), "expires_in": 3600, "scope": SCOPE }),
    )
}

fn param(url: &url::Url, name: &str) -> String {
    url.query_pairs()
        .find(|(k, _)| k == name)
        .unwrap()
        .1
        .into_owned()
}

async fn come_back(pending: &Pending, query: String) {
    let redirect = param(&pending.authorize, "redirect_uri");
    tokio::spawn(async move { reqwest::get(format!("{redirect}?{query}")).await });
}

#[tokio::test]
async fn a_machine_is_approved_and_its_token_is_held_and_reloaded() {
    let gateway = Arc::new(Gateway::default());
    *gateway.token.lock().unwrap() = granted("one");
    let base = start(gateway.clone()).await;
    let connector = Connector::new();
    let pending = connector
        .begin(&format!("{base}/mcp"), "Mac")
        .await
        .unwrap();
    assert_eq!(param(&pending.authorize, "code_challenge_method"), "S256");
    let state = param(&pending.authorize, "state");
    // Something else that finds the port first changes nothing.
    let stray = param(&pending.authorize, "redirect_uri").replace("callback", "other");
    tokio::spawn(async move { reqwest::get(stray).await });
    come_back(&pending, format!("code=c0de&state={state}")).await;
    let record = connector.finish(pending).await.unwrap();
    assert!(gateway.last_form.lock().unwrap().contains("code=c0de"));
    assert_eq!(record.gateway_base_url, base);
    assert!(!format!("{record:?}").contains("one"));

    let store = Arc::new(MemoryStore::default());
    let first = GatewayConnection::new(store.clone(), connector.clone(), || {});
    first.connect(record).await.unwrap();
    let second = GatewayConnection::new(store, connector, || {});
    assert_eq!(second.state(), State::Disconnected);
    second.load().await;
    assert_eq!(second.state(), State::Connected);
    assert_eq!(second.token().await.as_deref(), Some("one"));
    second.disconnect().await;
    assert_eq!(first.state(), State::Connected);
    assert_eq!(second.token().await, None);
}

#[tokio::test]
async fn an_answer_with_the_wrong_state_saves_nothing() {
    let gateway = Arc::new(Gateway::default());
    *gateway.token.lock().unwrap() = granted("one");
    let base = start(gateway.clone()).await;
    let connector = Connector::new();
    for query in [
        "code=c&state=forged",
        "code=c",
        "error=access_denied&state=forged",
    ] {
        let pending = connector
            .begin(&format!("{base}/mcp"), "Mac")
            .await
            .unwrap();
        come_back(&pending, query.into()).await;
        assert_eq!(
            connector.finish(pending).await.unwrap_err(),
            OAuthError::State,
            "{query}"
        );
    }
    assert_eq!(gateway.token_calls.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn a_server_that_names_a_plain_http_issuer_is_refused() {
    let gateway = Arc::new(Gateway::default());
    *gateway.issuer.lock().unwrap() = Some("http://attacker.invalid".into());
    let base = start(gateway).await;
    let connector = Connector::new();
    let error = connector.begin(&format!("{base}/mcp"), "Mac").await.err();
    assert_eq!(error, Some(OAuthError::Metadata));
    for bad in [
        "http://mcp.context.lc/mcp",
        "http://127.0.0.1.attacker.invalid/",
        "file:///x",
    ] {
        assert_eq!(
            connector.begin(bad, "Mac").await.err(),
            Some(OAuthError::Endpoint)
        );
    }
}

async fn expired(gateway: Arc<Gateway>, changed: Arc<AtomicUsize>) -> Arc<GatewayConnection> {
    let base = start(gateway).await;
    let connection = GatewayConnection::new(
        Arc::new(MemoryStore::default()),
        Connector::new(),
        move || {
            changed.fetch_add(1, Ordering::SeqCst);
        },
    );
    let record = json!({
        "endpoint": format!("{base}/mcp"), "gatewayBaseUrl": base, "issuer": base,
        "clientId": "client-1", "refreshToken": "old-refresh", "accessToken": "old", "expiresAt": 1, "scope": SCOPE,
    });
    let record = ConnectionRecord::parse(&record.to_string()).unwrap();
    connection.connect(record).await.unwrap();
    Arc::new(connection)
}

#[tokio::test]
async fn ten_callers_spend_one_refresh_token_once() {
    let gateway = Arc::new(Gateway::default());
    *gateway.token.lock().unwrap() = granted("new");
    let connection = expired(gateway.clone(), Default::default()).await;
    let asked: Vec<_> = (0..10)
        .map(|_| {
            let connection = connection.clone();
            tokio::spawn(async move { connection.token().await })
        })
        .collect();
    for call in asked {
        assert_eq!(call.await.unwrap().as_deref(), Some("new"));
    }
    assert_eq!(gateway.token_calls.load(Ordering::SeqCst), 1);

    // A 401 on that token renews it; a late 401 on an older one does not.
    connection.refused("old").await;
    connection.token().await;
    assert_eq!(gateway.token_calls.load(Ordering::SeqCst), 1);
    connection.refused("new").await;
    connection.token().await;
    assert_eq!(gateway.token_calls.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn the_account_is_learned_from_a_token_answer_and_kept() {
    let gateway = Arc::new(Gateway::default());
    let (status, mut body) = granted("new");
    body["account"] = "ana".into();
    *gateway.token.lock().unwrap() = (status, body);
    let connection = expired(gateway.clone(), Default::default()).await;
    let before = connection.owner().unwrap();
    let now = connection.credential().await.unwrap();
    assert_eq!(now.token, "new");
    assert_eq!(before.learned(&now.owner), Some(now.owner.clone()));
    assert_eq!(connection.owner(), Some(now.owner.clone()));

    // An answer that does not say leaves it known.
    *gateway.token.lock().unwrap() = granted("newer");
    connection.refused("new").await;
    let later = connection.credential().await.unwrap();
    assert_eq!((later.token.as_str(), &later.owner), ("newer", &now.owner));

    connection.disconnect().await;
    assert_eq!(connection.owner(), None);
    assert!(connection.credential().await.is_none());
}

#[tokio::test]
async fn only_a_dead_grant_is_thrown_away() {
    let gateway = Arc::new(Gateway::default());
    let changed = Arc::new(AtomicUsize::new(0));
    let connection = expired(gateway.clone(), changed.clone()).await;
    for passing in [
        (503, json!({})),
        (302, json!({})),
        (400, json!({ "error": "temporarily_unavailable" })),
        (200, json!("a login page")),
    ] {
        *gateway.token.lock().unwrap() = passing;
        assert_eq!(connection.token().await, None);
        assert_eq!(connection.state(), State::Connected);
    }
    *gateway.token.lock().unwrap() = (400, json!({ "error": "invalid_grant" }));
    assert_eq!(connection.token().await, None);
    assert_eq!(connection.state(), State::Revoked);
    assert_eq!(changed.load(Ordering::SeqCst), 1);
}

#[test]
fn a_grant_covers_meetings_only_with_both_halves() {
    assert!(grant_covers_meetings("context:write context:private"));
    assert!(grant_covers_meetings("*"));
    assert!(!grant_covers_meetings("context:write"));
    assert!(!grant_covers_meetings("context:private context:read"));
    assert!(!grant_covers_meetings(""));
}

#[test]
fn a_saved_record_that_could_leak_a_token_is_not_used() {
    let with = |base: &str| {
        json!({ "endpoint": "https://mcp.context.lc/mcp", "gatewayBaseUrl": base, "clientId": "c", "refreshToken": "r" }).to_string()
    };
    assert!(ConnectionRecord::parse(&with("https://mcp.context.lc")).is_some());
    assert!(ConnectionRecord::parse(&with("http://mcp.context.lc")).is_none());
    assert!(ConnectionRecord::parse("{}").is_none());
}
