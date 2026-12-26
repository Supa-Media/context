//! Answers with no length of their own, which come in pieces (`forwarder/pieces.rs`).

use super::*;

const IN_PIECES: &[(&str, &str)] = &[("x-context-out", "used"), ("x-context-ending", "pieces")];

#[tokio::test]
async fn an_answer_in_pieces_arrives_as_it_was_and_as_it_comes() {
    let fake = fake(IN_PIECES).await;
    let f = open(spec(&fake.url)).await.unwrap();
    let c = client(f.opened());
    // Two in one go, then one whose length and words are both split.
    fake.piece("\0\0\0\x05first\0\0\0\x02, ");
    let mut r = c.get(format!("https://{HOST}/")).send().await.unwrap();
    assert!(!r.headers().contains_key("x-context-ending"));
    let mut got = vec![];
    while got.len() < 7 {
        got.extend_from_slice(&r.chunk().await.unwrap().unwrap());
    }
    // All of it is here before anything more is sent.
    for part in ["\0\0", "\0\x06sec", "ond", "\0\0\0", "\0"] {
        fake.piece(part);
    }
    while let Some(more) = r.chunk().await.unwrap() {
        got.extend_from_slice(&more);
    }
    assert_eq!(got, b"first, second");
    let seen = fake.seen.lock().unwrap();
    assert_eq!(seen[0].headers["x-context-ending"], "pieces");
}

// Threat: "half an answer is taken for all of it".
#[tokio::test]
async fn an_answer_in_pieces_without_its_end_is_cut_wherever_it_stops() {
    for sent in [
        "\0\0\0\x05first",
        "\0\0\0\x05fir",
        "\0\0\0\x05first\0\0\0",
        "\0",
        "",
    ] {
        let fake = fake(IN_PIECES).await;
        let f = open(spec(&fake.url)).await.unwrap();
        fake.piece(sent);
        drop(fake.pieces);
        // It ends without an error on the way here, as a cut one can.
        let got = client(f.opened())
            .get(format!("https://{HOST}/"))
            .send()
            .await;
        let whole = match got {
            Ok(r) => r.bytes().await.is_ok(),
            Err(_) => false,
        };
        assert!(!whole, "{sent:?}");
    }
}
