//! Local relay for exercising the device host without a cloud registration.
//! The host opens the only database handle, read-only, and dials out.
mod relay;
use context_engine::Role;
use context_engine::{Command, Engine, Error};
use serde_json::{json, Value};
use std::{
    io::{self, BufRead},
    net::{TcpListener, TcpStream},
    sync::{Arc, Mutex},
    thread,
};
use tungstenite::{Message, WebSocket};
use uuid::Uuid;

type Session = Arc<Mutex<Option<String>>>;
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

fn read(engine: &mut Engine, input: &str) -> (u16, Value) {
    let Ok(command) = serde_json::from_str::<Command>(input) else {
        return (400, Value::Null);
    };
    match command {
        Command::List { .. } | Command::Read { .. } => (),
        Command::Query { ref text, .. } if text.as_ref().is_some_and(|s| !s.trim().is_empty()) => {}
        _ => return (403, Value::Null),
    }
    match engine.execute(Role::Guest, command) {
        Ok(value) => (200, json!({"result":value})),
        Err(Error::NotFound | Error::Forbidden) => (404, Value::Null),
        Err(_) => (400, Value::Null),
    }
}

fn host(mut socket: WebSocket<TcpStream>, mut engine: Engine, session: Session) -> Result<()> {
    while let Message::Text(frame) = socket.read()? {
        let (grant, body) = frame.split_once('\n').ok_or("invalid request")?;
        let allowed = || session.lock().unwrap().as_deref() == Some(grant);
        let (status, data) = if allowed() {
            read(&mut engine, body)
        } else {
            (403, Value::Null)
        };
        let response = serde_json::to_string(&data)?;
        let reply = if !allowed() {
            "403\nnull".into()
        } else if response.len() > 4 * 1024 * 1024 {
            "413\nnull".into()
        } else {
            format!("{status}\n{response}")
        };
        socket.send(Message::Text(reply))?;
    }
    Ok(())
}

fn run() -> Result<()> {
    let path = std::env::args_os()
        .nth(1)
        .ok_or("pass a trusted workspace directory")?;
    let engine = Engine::open_read_only(path)?;
    let session = Session::default();
    // Both ends live in this test process. Pin the exact local peer before
    // upgrading and close the ephemeral pairing listener immediately.
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;
    let outbound = TcpStream::connect(addr)?;
    let (inbound, peer) = listener.accept()?;
    drop(listener);
    if peer != outbound.local_addr()? {
        return Err("unexpected peer".into());
    }
    let state = session.clone();
    thread::spawn(move || -> Result<()> {
        let (socket, _) = tungstenite::client(format!("ws://{addr}/workspace"), outbound)?;
        host(socket, engine, state)
    });
    let socket = tungstenite::accept(inbound)?;
    let http = tiny_http::Server::http("127.0.0.1:0")?;
    println!("http://{}/", http.server_addr());
    let state = session.clone();
    thread::spawn(move || relay::serve(http, socket, state));
    eprintln!("Off. Type on to share guest-visible notes, off to revoke, or quit.");
    for line in io::stdin().lock().lines() {
        match line?.trim() {
            "on" => {
                let code = Uuid::new_v4().simple().to_string();
                *session.lock().unwrap() = Some(code.clone());
                println!("Reader code {code}");
            }
            "off" => {
                *session.lock().unwrap() = None;
                println!("Off");
            }
            "quit" => break,
            _ => eprintln!("Use on, off or quit."),
        }
    }
    Ok(())
}
fn main() {
    if run().is_err() {
        eprintln!("Could not start the local hosting preview. Check the workspace directory and try again.");
        std::process::exit(1)
    }
}
