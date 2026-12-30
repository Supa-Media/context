//! Replay trusted workspace operations in one process. Results stay local.
use context_engine::Engine;
use serde_json::json;
use std::{
    fs::{File, OpenOptions},
    io::{BufRead, BufReader, BufWriter, Write},
    path::PathBuf,
    time::Instant,
};

fn run() -> Result<(), &'static str> {
    let mut args = std::env::args_os().skip(1);
    let usage = "usage: context-replay DATA_DIR";
    let dir = PathBuf::from(args.next().ok_or(usage)?);
    if args.next().is_some() {
        return Err(usage);
    }
    let input = File::open(dir.join("workload.jsonl")).map_err(|_| "cannot open workload")?;
    let mut engine = Engine::open(dir.join("compat")).map_err(|_| "cannot open fixture store")?;
    let mut options = OpenOptions::new();
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let file = options
        .create(true)
        .write(true)
        .truncate(true)
        .open(dir.join("rust.jsonl"))
        .map_err(|_| "cannot open output")?;
    let mut output = BufWriter::new(file);
    for line in BufReader::new(input).lines() {
        let line = line.map_err(|_| "cannot read workload")?;
        let reply = match serde_json::from_str(&line) {
            Ok(request) => {
                let start = Instant::now();
                let response = engine.fixture_request(request);
                let us = start.elapsed().as_secs_f64() * 1_000_000.0;
                match response {
                    Ok(result) => json!({"ok":true,"result":result,"us":us}),
                    Err(e) => json!({"ok":false,"error":e.code(),"us":us}),
                }
            }
            Err(_) => json!({"ok":false,"error":"invalid","us":0}),
        };
        serde_json::to_writer(&mut output, &reply).map_err(|_| "cannot write output")?;
        output.write_all(b"\n").map_err(|_| "cannot write output")?;
    }
    output.flush().map_err(|_| "cannot flush output")
}

fn main() {
    if let Err(message) = run() {
        eprintln!("{message}");
        std::process::exit(1);
    }
}
