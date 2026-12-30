use crate::{Result, Session};
use std::{io::Read, net::TcpStream};
use tiny_http::{Header, Method, Request, Response, Server};
use tungstenite::{Message, WebSocket};

fn respond(req: Request, status: u16, mime: &str, body: &str) {
    let mut response = Response::from_string(body).with_status_code(status);
    for (name,value) in [
        ("Content-Type",mime),("Cache-Control","no-store"),
        ("X-Content-Type-Options","nosniff"),
        ("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    ] {
        response.add_header(Header::from_bytes(name,value).unwrap());
    }
    let _ = req.respond(response);
}

fn forward(socket: &mut WebSocket<TcpStream>, grant: &str, body: &str) -> Result<(u16, String)> {
    socket.send(Message::Text(format!("{grant}\n{body}")))?;
    let Message::Text(answer) = socket.read()? else {
        return Err("disconnected".into());
    };
    let (status, data) = answer.split_once('\n').ok_or("bad response")?;
    Ok((status.parse()?, data.into()))
}

pub(super) fn serve(http: Server, mut socket: WebSocket<TcpStream>, session: Session) {
    let address = http.server_addr().to_string();
    for mut req in http.incoming_requests() {
        let deny = |req, status| respond(req, status, "application/json", "null");
        let header = |name: &'static str| {
            req.headers()
                .iter()
                .find(|h| h.field.equiv(name))
                .map(|h| h.value.as_str())
        };
        if header("Host") != Some(address.as_str())
            || header("Origin").is_some_and(|o| o != format!("http://{address}"))
        {
            deny(req, 403);
            continue;
        }
        if req.method() == &Method::Get {
            let (mime, body) = match req.url() {
                "/" => (
                    "text/html; charset=utf-8",
                    include_str!("../../local/web/index.html"),
                ),
                "/viewer.mjs" => (
                    "text/javascript",
                    include_str!("../../local/web/viewer.mjs"),
                ),
                "/adapter.mjs" => (
                    "text/javascript",
                    include_str!("../../local/web/adapter.mjs"),
                ),
                "/viewer.css" => ("text/css", include_str!("../../local/web/viewer.css")),
                _ => {
                    deny(req, 404);
                    continue;
                }
            };
            respond(req, 200, mime, body);
            continue;
        }
        if req.method() != &Method::Post || req.url() != "/v1/execute" {
            deny(req, 404);
            continue;
        }
        let Some(grant) = header("Authorization")
            .and_then(|h| h.strip_prefix("Bearer "))
            .map(str::to_owned)
        else {
            deny(req, 401);
            continue;
        };
        let allowed = || session.lock().unwrap().as_ref() == Some(&grant);
        if !allowed() {
            deny(req, 403);
            continue;
        }
        let mut body = String::new();
        if req
            .as_reader()
            .take(65537)
            .read_to_string(&mut body)
            .is_err()
            || body.len() > 65536
        {
            deny(req, 400);
            continue;
        }
        match forward(&mut socket, &grant, &body) {
            Ok((status, data)) if allowed() => respond(req, status, "application/json", &data),
            Ok(_) => deny(req, 403),
            Err(_) => {
                deny(req, 503);
                break;
            }
        }
    }
}
