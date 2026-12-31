//! The same moves against the gateway's own code (`apps/mcp`), rather than the stand-in.
use super::*;

/// The gateway's route and workspace object themselves, over a pipe.
struct Real(
    tokio::sync::Mutex<(
        std::process::ChildStdin,
        std::io::BufReader<std::process::ChildStdout>,
    )>,
);
impl Door for Real {
    async fn ask(&self, body: Value) -> Result<Value, No> {
        use std::io::{BufRead, Write};
        let mut pipe = self.0.lock().await;
        writeln!(pipe.0, "{body}").unwrap();
        let mut line = String::new();
        pipe.1.read_line(&mut line).unwrap();
        let mut said: Value = serde_json::from_str(&line).unwrap();
        heard(said["status"] == 200, said["answer"].take())
    }
}
impl Real {
    async fn texts(&self) -> Vec<(String, String, bool)> {
        let items = self
            .ask(json!({"action":"list","files":true}))
            .await
            .unwrap()["items"]
            .take();
        let mut all = vec![];
        for item in items
            .as_array()
            .unwrap()
            .iter()
            .filter(|i| i["kind"] != "folder")
        {
            let text = |v: &Value| v.as_str().unwrap().to_owned();
            if item["kind"] != "note" {
                let field = if item["kind"] == "file" {
                    "id"
                } else {
                    "attachment"
                };
                let mut asked = json!({"action":"file","etag":item["etag"],"at":0});
                asked[field] = item["id"].clone();
                let read = self.ask(asked).await.unwrap();
                let sum = format!("bytes {}", text(&read["hash"]));
                all.push((text(&item["path"]), sum, item["team"] == true));
                continue;
            }
            let read = self
                .ask(json!({"action":"read","ids":[item["id"]]}))
                .await
                .unwrap();
            all.push((
                text(&item["path"]),
                text(&read["notes"][0]["text"]),
                item["team"] == true,
            ));
        }
        all.sort();
        all
    }
    async fn go(&self, mac: &Mac, to: &str) {
        mac.ready_through(self, to).await;
        self.ask(json!({"action":"approve","move":to})).await.ok();
        let said = mac
            .say(self, json!({"action":"step","to":to,"approval":YES}))
            .await;
        assert_eq!(said, json!({"ok":true,"value":{"step":"done"}}));
    }
}

fn open(notes: &Value) -> (std::process::Child, Real) {
    let mcp = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../mcp");
    let mut node = std::process::Command::new("node")
        .args([
            "--experimental-transform-types",
            "--disable-warning=ExperimentalWarning",
            "--import",
            "./test/tsRegister.mjs",
            "test/hostingMoveDoor.mjs",
        ])
        .arg(notes.to_string())
        .current_dir(mcp)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let out = std::io::BufReader::new(node.stdout.take().unwrap());
    let cloud = Real(tokio::sync::Mutex::new((node.stdin.take().unwrap(), out)));
    (node, cloud)
}

/// Needs node and an installed `apps/mcp`: `cargo test -p context-device-link real -- --ignored`.
#[tokio::test]
#[ignore]
async fn the_real_workspace_object_agrees() {
    let notes = json!({"projects/a.md":"# A\n","projects/b.md":"---\nk: 1\n---\n# B é\n","projects/deep/c.md":"","projects/gone.md":"bye\n","hr/pay.md":"secret\n",
        "files":{"projects/pic.png":STANDARD.encode(PNG),"projects/deep/sums.csv":STANDARD.encode("a,b\né,1\n"),"hr/film.mov":PIECE + 10},
        "attachments":{"paste-1.png":STANDARD.encode(PNG)}});
    let (mut node, cloud) = open(&notes);
    let mac = Mac::new();
    let before = cloud.texts().await;
    assert_eq!(before.len(), 9);
    cloud.go(&mac, "mac").await;
    assert_eq!(mac.texts(), before);

    let projects = mac.folder_at("projects").0;
    let (a, v) = mac.id_at("projects/a.md");
    let (b, bv) = mac.id_at("projects/b.md");
    mac.run(json!({"op":"save","id":a,"expected":v,"markdown":"# A two\n"}))
        .unwrap();
    mac.run(json!({"op":"move","id":a,"expected":v + 1,"parent":projects,"name":"t.md"}))
        .unwrap();
    mac.run(json!({"op":"move","id":b,"expected":bv,"parent":projects,"name":"a.md"}))
        .unwrap();
    mac.run(json!({"op":"move","id":a,"expected":v + 2,"parent":projects,"name":"b.md"}))
        .unwrap();
    let (deep, dv) = mac.folder_at("projects/deep");
    mac.run(json!({"op":"move","id":deep,"expected":dv,"parent":projects,"name":"deeper"}))
        .unwrap();
    let (pay, pv) = mac.id_at("hr/pay.md");
    mac.run(json!({"op":"move","id":pay,"expected":pv,"parent":projects,"name":"pay.md"}))
        .unwrap();
    let new = mac
        .run(json!({"op":"create","kind":"folder","name":"new","parent":projects}))
        .unwrap();
    for (name, private) in [("n.md", false), ("mine.md", true)] {
        mac.run(json!({"op":"create","kind":"note","name":name,"parent":new["id"],"private":private,"markdown":name})).unwrap();
    }
    let shut = mac
        .run(json!({"op":"create","kind":"folder","name":"shut","private":true}))
        .unwrap();
    let (c, cv) = mac.id_at("projects/deeper/c.md");
    mac.run(json!({"op":"move","id":c,"expected":cv,"parent":shut["id"],"name":"c.md"}))
        .unwrap();
    // Files made, changed and moved here, big and small, and a picture pasted into a note.
    mac.keep(
        &vec![9u8; PIECE * 2 + 3],
        json!({"name":"big.bin","parent":shut["id"]}),
    );
    mac.keep(b"pasted", json!({"attachment":"paste-2.png"}));
    mac.run(json!({"op":"create","kind":"note","name":"made.csv","parent":projects,"private":true,"markdown":"x\n"}))
        .unwrap();
    let rows = mac.run(json!({"op":"list","parent":projects})).unwrap();
    let pic = rows
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["name"] == "pic.png")
        .unwrap()["id"]
        .clone();
    mac.keep(b"drawn over", json!({"id":pic,"expected":1}));
    mac.run(json!({"op":"move","id":pic,"expected":2,"parent":shut["id"],"name":"moved.png"}))
        .unwrap();
    let (gone, version) = mac.id_at("projects/gone.md");
    {
        let mut device = mac.device.lock().unwrap();
        let writer = device.hosted_writer("ws_one").unwrap();
        let delete = context_engine::Command::Delete {
            id: gone,
            expected: version,
        };
        writer
            .lock()
            .unwrap()
            .execute(context_engine::Role::Owner, delete)
            .unwrap();
    }
    let here = mac.texts();
    cloud.go(&mac, "cloud").await;
    assert_eq!(cloud.texts().await, here);
    assert!(mac.run(json!({"op":"list"})).is_err());
    cloud.go(&mac, "mac").await;
    assert_eq!(mac.texts(), here);
    let _ = node.kill();
    let _ = node.wait();
}

/// The same, for one that was made on this Mac: the gateway's own standard folders are already there.
#[tokio::test]
#[ignore]
async fn the_real_workspace_object_takes_in_one_born_here() {
    let (mut node, cloud) = open(&json!({}));
    let mac = Mac::new();
    let server = mac.hosts();
    cloud
        .ask(json!({"action":"born","serverId":server}))
        .await
        .unwrap();
    let mut here = mac.texts();
    // The cloud's rules decide who reads: nothing there opens the top level to the team, so what sits there stays closed.
    let top = here.iter_mut().find(|note| note.0 == "top.md").unwrap();
    top.2 = false;
    assert_eq!(
        mac.say(&cloud, json!({"action":"step","to":"cloud"})).await["value"]["preparing"],
        true
    );
    cloud.go(&mac, "cloud").await;
    assert_eq!(cloud.texts().await, here);
    cloud.go(&mac, "mac").await;
    assert_eq!(mac.texts(), here);
    let _ = node.kill();
    let _ = node.wait();
}
