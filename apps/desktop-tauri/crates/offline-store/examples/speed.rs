//! How long the store takes to answer the page, on made-up notes the size of a large workspace.
//!   cargo run --release -p context-offline-store --example speed -- <notes> [file to write the whole list to]

use context_offline_store::{NotesStore, Scope, Slot};
use serde_json::json;
use std::{env, error::Error, fs, time::Instant};

fn middle(mut times: Vec<f64>) -> String {
    times.sort_by(f64::total_cmp);
    let at = |share: f64| times[((times.len() - 1) as f64 * share) as usize];
    format!("median {:.3} ms, 95th {:.3} ms", at(0.5), at(0.95))
}

fn main() -> Result<(), Box<dyn Error>> {
    let count: usize = env::args().nth(1).ok_or("how many notes?")?.parse()?;
    let dir = tempfile::tempdir()?;
    let (scope, ws) = (Scope::Private, "w1");
    let path = |n: usize| {
        format!(
            "projects/project-number-{}/research-and-notes/2026-12-{:02}-note-about-thing-{n}.md",
            n % 400,
            n % 28 + 1
        )
    };
    let etag = |n: usize| {
        format!("c2.doc-4b9198cd-1231-48aa-8f17-{n:012}.r-18dc9300-8e0b-413d-a816-{n:012}")
    };
    let entries: Vec<_> = (0..count)
        .map(|n| {
            json!({"path": path(n), "etag": etag(n), "rawEtag": etag(n), "visibility": "private", "inherited": "private",
                   "exception": false, "readOnly": false, "body": true, "syncedAt": 1_798_000_000_000_u64, "size": 4000})
        })
        .collect();
    let list = json!({"v": 1, "lastSyncedAt": 5, "folders": [], "entries": entries}).to_string();
    if let Some(file) = env::args().nth(2) {
        fs::write(file, &list)?;
    }
    {
        let store = NotesStore::open(dir.path())?;
        store.write_index(scope, ws, &list)?;
        let text = "Words in a note, about as many as most notes have. ".repeat(80);
        for n in 0..count {
            let record = json!({"path": path(n), "etag": etag(n), "text": text}).to_string();
            store.write_body(scope, ws, Slot::Current, &path(n), &record)?;
        }
    }
    println!(
        "{count} notes, the whole list is {:.1} MB",
        list.len() as f64 / 1e6
    );

    // A new connection each time for the first figure: what the first note after a launch costs.
    let mut first = Vec::new();
    for n in 0..20 {
        let started = Instant::now();
        let store = NotesStore::open(dir.path())?;
        store
            .read_note(scope, ws, &path(n * 97))?
            .ok_or("missing")?;
        first.push(started.elapsed().as_secs_f64() * 1e3);
    }
    println!("open the store and read one note: {}", middle(first));

    let store = NotesStore::open(dir.path())?;
    let mut note = Vec::new();
    let mut folder = Vec::new();
    for n in 0..500 {
        let started = Instant::now();
        store
            .read_note(scope, ws, &path(n * 37 % count))?
            .ok_or("missing")?;
        note.push(started.elapsed().as_secs_f64() * 1e3);
        let started = Instant::now();
        store.list_folder(
            scope,
            ws,
            &format!("projects/project-number-{}/research-and-notes", n % 400),
        )?;
        folder.push(started.elapsed().as_secs_f64() * 1e3);
    }
    println!("read one note: {}", middle(note));
    println!("list one folder: {}", middle(folder));
    let mut whole = Vec::new();
    for _ in 0..10 {
        let started = Instant::now();
        store.read_index(scope, ws)?.ok_or("missing")?;
        whole.push(started.elapsed().as_secs_f64() * 1e3);
    }
    println!("read the whole list: {}", middle(whole));
    Ok(())
}
