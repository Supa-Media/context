use super::*;
use crate::test_support::{Gateway, Token, KEPT};
use serde_json::json;

const ID: &str = "0123456789abcdef0123456789abcdef";

fn person(nth: usize, name: &str) -> Record {
    Record::person(format!("+1555{nth}"), name.to_owned())
}

/// A session with a gateway, and the switch that ends it.
fn session<'a>(
    client: &'a Client,
    gateway: &Gateway,
    token: &'a Token,
) -> (watch::Sender<bool>, Session<'a, Token>) {
    let (switch, cancelled) = watch::channel(false);
    (
        switch,
        Session::new(client, &gateway.endpoint, token, cancelled).unwrap(),
    )
}

#[tokio::test]
async fn records_go_up_with_the_token_in_a_header_only() {
    let gateway = Gateway::start(|_| KEPT).await;
    let client = client().unwrap();
    let (_on, session) = session(&client, &gateway, &Token(Some("cat_fake")));
    session.records(&[person(1, "Ada")]).await.unwrap();
    session.file(ID, ID, b"picture".to_vec()).await.unwrap();

    let [batch, file] = &gateway.requests()[..] else {
        panic!("two requests")
    };
    assert_eq!(
        (batch.method.as_str(), batch.path.as_str()),
        ("POST", "/messages/imessage/batch")
    );
    assert_eq!(
        batch.json(),
        json!({"v": 1, "records": [{"v": 1, "kind": "person", "handle": "+15551", "name": "Ada"}]})
    );
    assert_eq!(file.path, format!("/messages/imessage/file/{ID}/{ID}"));
    assert_eq!(file.body, b"picture");
    for request in [batch, file] {
        assert_eq!(request.authorization, "Bearer cat_fake");
        assert!(!request.path.contains("cat_fake"));
    }
}

#[tokio::test]
async fn every_refusal_has_its_code() {
    for (status, problem, passes) in [
        (400, Problem::Refused, false),
        (401, Problem::Reconnect, false),
        (403, Problem::NotAllowed, false),
        (404, Problem::NotAvailable, false),
        (413, Problem::Refused, false),
        (429, Problem::Busy, true),
        (500, Problem::Unavailable, true),
    ] {
        let gateway = Gateway::start(move |_| (status, "words from the server")).await;
        let client = client().unwrap();
        let (_on, session) = session(&client, &gateway, &Token(Some("t")));
        assert_eq!(session.records(&[person(1, "Ada")]).await, Err(problem));
        assert_eq!(problem.passes(), passes);
    }
}

#[tokio::test]
async fn an_answer_that_is_not_the_contracts_is_not_kept() {
    for body in [
        "<html>sign in</html>",
        r#"{"ok":false}"#,
        r#"{"ok":"true"}"#,
        "",
    ] {
        let gateway = Gateway::start(move |_| (200, body)).await;
        let client = client().unwrap();
        let (_on, session) = session(&client, &gateway, &Token(Some("t")));
        assert_eq!(
            session.records(&[person(1, "Ada")]).await,
            Err(Problem::Unavailable)
        );
    }
}

#[tokio::test]
async fn texts_do_not_follow_a_redirect() {
    let gateway = Gateway::start(|request| {
        if request.path == "/elsewhere" {
            KEPT
        } else {
            (307, "")
        }
    })
    .await;
    let client = client().unwrap();
    let (_on, session) = session(&client, &gateway, &Token(Some("t")));
    assert_eq!(
        session.records(&[person(1, "Ada")]).await,
        Err(Problem::Unavailable)
    );
    assert_eq!(gateway.requests().len(), 1);
}

#[tokio::test]
async fn signed_out_or_offline_sends_nothing() {
    let gateway = Gateway::start(|_| KEPT).await;
    let client = client().unwrap();
    let (_on, out) = session(&client, &gateway, &Token(None));
    assert_eq!(
        out.records(&[person(1, "Ada")]).await,
        Err(Problem::Reconnect)
    );
    assert!(gateway.requests().is_empty());

    let (_keep, cancelled) = watch::channel(false);
    let nowhere = Session::new(
        &client,
        "http://127.0.0.1:1/mcp",
        &Token(Some("t")),
        cancelled,
    )
    .unwrap();
    assert_eq!(
        nowhere.records(&[person(1, "Ada")]).await,
        Err(Problem::Offline)
    );
}

#[tokio::test]
async fn switching_off_ends_a_request_under_way() {
    let gateway = Gateway::start(|_| (0, "")).await;
    let client = client().unwrap();
    let (switch, session) = session(&client, &gateway, &Token(Some("t")));
    let records = [person(1, "Ada")];
    let (sent, ()) = tokio::join!(session.records(&records), async {
        while gateway.requests().is_empty() {
            tokio::task::yield_now().await;
        }
        switch.send_replace(true);
    });
    assert_eq!(sent, Err(Problem::Offline));
}

#[tokio::test]
async fn a_file_over_the_limit_never_leaves() {
    let gateway = Gateway::start(|_| KEPT).await;
    let client = client().unwrap();
    let (_on, session) = session(&client, &gateway, &Token(Some("t")));
    assert_eq!(
        session
            .file(ID, ID, vec![0; MAX_FILE_BYTES as usize + 1])
            .await,
        Err(Problem::Refused)
    );
    assert!(gateway.requests().is_empty());
}

#[test]
fn batches_keep_to_the_contract() {
    let many: Vec<Record> = (0..MAX_RECORDS * 2 + 1)
        .map(|nth| person(nth, "Ada"))
        .collect();
    let counts = |records: &[Record]| -> Vec<usize> {
        let bodies = batches(records).unwrap();
        assert!(bodies.iter().all(|body| body.len() <= MAX_BODY_BYTES));
        let count = |body: &Vec<u8>| {
            serde_json::from_slice::<serde_json::Value>(body).unwrap()["records"]
                .as_array()
                .unwrap()
                .len()
        };
        bodies.iter().map(count).collect()
    };
    assert_eq!(counts(&many), [MAX_RECORDS, MAX_RECORDS, 1]);
    let long: Vec<Record> = (0..5)
        .map(|nth| person(nth, &"é".repeat(700_000)))
        .collect();
    assert_eq!(counts(&long), [2, 2, 1]);
    assert!(counts(&[]).is_empty());
}

#[test]
fn a_key_is_encoded_as_javascript_does() {
    assert_eq!(encoded("a b/c+é(1)'~"), "a%20b%2Fc%2B%C3%A9(1)'~");
}

#[test]
fn only_the_origin_of_an_endpoint_is_used() {
    let client = client().unwrap();
    let token = Token(None);
    let origin = |endpoint| {
        Session::new(&client, endpoint, &token, watch::channel(false).1)
            .map(|session| session.origin)
    };
    assert_eq!(
        origin("https://gateway.example.test/mcp?x=1").as_deref(),
        Some("https://gateway.example.test")
    );
    assert_eq!(origin("not a url"), None);
}
