//! One request per process. Only the local parity harness starts this binary.
use context_engine::{Engine, Error, Result};
use serde_json::{json, Value};
fn run() -> Result<Value> {
    let dir = std::env::args_os()
        .nth(1)
        .ok_or(Error::Invalid("missing fixture directory".into()))?;
    let request = serde_json::from_reader(std::io::stdin())
        .map_err(|_| Error::Invalid("invalid request".into()))?;
    Engine::open(dir)?.fixture_request(request)
}
fn main() {
    let reply = match run() {
        Ok(result) => json!({"ok":true,"result":result}),
        Err(e) => json!({"ok":false,"error":e.code(),"message":e.to_string()}),
    };
    println!("{reply}");
}
