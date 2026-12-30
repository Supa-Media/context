//! Local relay for exercising the device host without a cloud registration.
//! The host opens the only database handle, read-only, and dials out.
mod relay;
use std::{
    io::{self, BufRead},
    net::{TcpListener, TcpStream},
    thread,
};
use tungstenite::{Message, WebSocket};
use uuid::Uuid;
use workspace_host::{Consent as Session, Host, Request};

// Synthetic identities are confined to this in-process relay.
const ACTOR: &str = "local-reader";
const MACHINE: &str = "local-machine";
const WORKSPACE: &str = "local-workspace";
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

fn host(mut socket: WebSocket<TcpStream>, mut engine: Host, session: Session) -> Result<()> {
    while let Message::Text(frame) = socket.read()? {
        let (grant, body) = frame.split_once('\n').ok_or("invalid request")?;
        let allowed = || session.allowed(ACTOR, grant);
        let (status, data) = engine.handle(Request {
            request_id: &Uuid::new_v4().to_string(),
            actor: ACTOR,
            machine: MACHINE,
            workspace: WORKSPACE,
            grant,
            command: body,
        });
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
    let (engine, session) = Host::open(path, MACHINE, WORKSPACE)?;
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
                let code = session.approve(ACTOR).ok_or("host disconnected")?;
                println!("Reader code {code}");
            }
            "off" => {
                session.revoke();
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
