//! Keeps the live console the way the app does, then writes out the launch
//! document and every file it names, for the speed bench's web view.
//!   cargo run -p context-mirror --example keep -- <folder>

use context_mirror::{HttpFetch, Mirror};
use std::{env, error::Error, fs, path::PathBuf, time::Instant};

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn Error>> {
    let out = PathBuf::from(env::args().nth(1).ok_or("give a folder")?);
    let live = "https://context.lc/console";
    let mirror = Mirror::open(&out.join("store"), live, "bench").ok_or("no mirror")?;
    println!("{:?}", mirror.refresh(&HttpFetch::new()?).await);
    let started = Instant::now();
    let html = mirror.launch_document().ok_or("no launch document")?;
    println!("document {} bytes in {:?}", html.len(), started.elapsed());
    fs::write(out.join("launch.html"), &html)?;
    for rest in html.split("app://console").skip(1) {
        let path = &rest[..rest.find('"').unwrap_or(rest.len())];
        if path.ends_with(".js") {
            let started = Instant::now();
            let body = mirror
                .respond(&format!("app://console{path}"), "*/*", "")
                .body;
            if body.len() > 2_000_000 {
                println!("{path} {} bytes in {:?}", body.len(), started.elapsed());
            }
            let file = out.join(path.trim_start_matches('/'));
            fs::create_dir_all(file.parent().ok_or("no folder")?)?;
            fs::write(file, body)?;
        }
    }
    Ok(())
}
