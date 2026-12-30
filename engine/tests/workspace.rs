use context_engine::{Engine, Result, Role};
use serde_json::{json, Value};
fn run(e: &mut Engine, c: Value) -> Result<Value> {
    e.execute(Role::Owner, serde_json::from_value(c).unwrap())
}
#[test]
fn restart_rebuild_and_restore() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut e = Engine::open(dir.path())?;
    let parent = run(&mut e, json!({"op":"create","kind":"folder","name":"Team"}))?["id"].clone();
    let id=run(&mut e,json!({"op":"create","kind":"note","parent":parent,"name":"Review.md","markdown":"---\nstatus: draft\n---\nRelease review"}))?["id"].clone();
    let read = json!({"op":"read","id":id});
    let search =
        json!({"op":"query","properties":{"status":"ready"},"text":"release","folder":parent});
    run(
        &mut e,
        json!({"op":"patch","id":id,"expected":1,"properties":{"status":"ready"}}),
    )?;
    assert_eq!(
        run(
            &mut e,
            json!({"op":"save","id":id,"expected":2,"markdown":"---\nmalformed"})
        )
        .unwrap_err()
        .code(),
        "invalid"
    );
    drop(e);
    let mut e = Engine::open(dir.path())?;
    run(&mut e, json!({"op":"reindex"}))?;
    assert_eq!(run(&mut e, search.clone())?[0]["version"], 2);
    let snap = dir.path().join("snap");
    e.export_to(&snap)?;
    let mut copy = Engine::open(dir.path().join("copy"))?;
    copy.import_from(&snap)?;
    assert_eq!(run(&mut copy, read.clone())?, run(&mut e, read.clone())?);
    run(
        &mut copy,
        json!({"op":"restore","id":id,"expected":2,"revision":1}),
    )?;
    assert_eq!(run(&mut copy, search)?, json!([]));
    assert_eq!(
        run(&mut copy, json!({"op":"history","id":id}))?,
        json!([3, 2, 1])
    );
    run(&mut copy, json!({"op":"delete","id":id,"expected":3}))?;
    assert_eq!(run(&mut copy, read).unwrap_err().code(), "not_found");
    Ok(())
}
#[test]
fn competing_writes() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut a = Engine::open(dir.path())?;
    let mut b = Engine::open(dir.path())?;
    let id = run(&mut a, json!({"op":"create","name":"a","kind":"note"}))?["id"].clone();
    let save = json!({"op":"save","id":id,"expected":1,"markdown":"edited"});
    let other = save.clone();
    let job = std::thread::spawn(move || run(&mut a, other));
    let result = run(&mut b, save);
    let results = [job.join().unwrap(), result];
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    assert_eq!(
        results.into_iter().find_map(|r| r.err()).unwrap().code(),
        "conflict"
    );
    Ok(())
}
