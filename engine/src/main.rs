//! Local transports for the engine. Each HTTP request goes through exactly the
//! same command parser and engine entry point as a CLI invocation.
use context_engine::{Command, Engine, Error, Role};
use serde_json::{json, Value};
use std::{
    env,
    io::{self, Read},
    path::Path,
    process::ExitCode,
};
use tiny_http::{Header, Method, Request, Response, Server};

const LIMIT: usize = 4 * 1024 * 1024;
const HELP: &str = r#"Context local workspace
  context DIR exec 'JSON'    Run one command as the workspace owner
  context DIR exec           Read one JSON command from stdin
  context DIR export DEST    Export workspace to a local directory
  context DIR import SRC     Import workspace from a local directory
  context DIR view [PORT]     Read-only workspace browser on 127.0.0.1
  context DIR serve [PORT]   Listen on 127.0.0.1 (default port 7400)

Set CONTEXT_TOKEN before serving. Optionally set a distinct CONTEXT_GUEST_TOKEN
for read-only access. Use printable ASCII tokens without spaces. Send a JSON
command to POST /v1/execute with Authorization: Bearer <token>.
Maximum input size is 4 MiB. The server processes one command at a time."#;

type Reply = (u16, Value);

fn fail(status: u16, code: &str, message: &str) -> Reply {
    (status, json!({"ok":false,"error":code,"message":message}))
}

fn engine_error(err: Error) -> Reply {
    let status = match err.code() {
        "invalid" => 400,
        "forbidden" => 403,
        "not_found" => 404,
        "conflict" => 409,
        _ => {
            eprintln!("Workspace error: {err}");
            return fail(500, "internal", "Workspace operation failed");
        }
    };
    fail(status, err.code(), &err.to_string())
}

fn too_large() -> Reply {
    fail(413, "invalid", "Command exceeds 4 MiB")
}

fn parse(input: impl Read) -> Result<Command, Reply> {
    let mut bytes = Vec::new();
    input
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| fail(400, "invalid", "Could not read command"))?;
    if bytes.len() > LIMIT {
        return Err(too_large());
    }
    serde_json::from_slice(&bytes).map_err(|err| fail(400, "invalid", &err.to_string()))
}

fn execute(engine: &mut Engine, role: Role, command: Command) -> Reply {
    match engine.execute(role, command) {
        Ok(result) => (200, json!({"ok":true,"result":result})),
        Err(err) => engine_error(err),
    }
}

struct Tokens {
    owner: String,
    guest: Option<String>,
}

impl Tokens {
    fn load() -> Result<Self, Reply> {
        let owner = env::var("CONTEXT_TOKEN")
            .map_err(|_| fail(400, "invalid", "Set CONTEXT_TOKEN to start the server"))?;
        let guest = match env::var("CONTEXT_GUEST_TOKEN") {
            Ok(token) => Some(token),
            Err(env::VarError::NotPresent) => None,
            Err(_) => return Err(fail(400, "invalid", "Invalid CONTEXT_GUEST_TOKEN")),
        };
        let valid = |s: &String| !s.is_empty() && s.bytes().all(|b| b.is_ascii_graphic());
        if !valid(&owner) || guest.as_ref().is_some_and(|g| g == &owner || !valid(g)) {
            return Err(fail(
                400,
                "invalid",
                "Use distinct nonempty printable ASCII tokens without spaces",
            ));
        }
        Ok(Self { owner, guest })
    }

    fn role(&self, req: &Request) -> Option<Role> {
        let mut headers = req
            .headers()
            .iter()
            .filter(|h| h.field.equiv("Authorization"));
        let token = headers.next()?.value.as_str().strip_prefix("Bearer ")?;
        if headers.next().is_some() {
            return None;
        }
        if token == self.owner {
            Some(Role::Owner)
        } else if Some(token) == self.guest.as_deref() {
            Some(Role::Guest)
        } else {
            None
        }
    }
}

fn handle(req: &mut Request, engine: &mut Engine, tokens: &Tokens, viewer: bool) -> Reply {
    if req.url() != "/v1/execute" {
        return fail(404, "not_found", "Unknown endpoint");
    }
    if req.method() != &Method::Post {
        return fail(405, "invalid", "Use POST");
    }
    let Some(role) = tokens.role(req) else {
        return fail(401, "unauthorized", "A valid bearer token is required");
    };
    if req.body_length().is_some_and(|size| size > LIMIT) {
        return too_large();
    }
    match parse(req.as_reader()) {
        Ok(command)
            if viewer
                && !matches!(
                    command,
                    Command::List { .. } | Command::Read { .. } | Command::Query { .. }
                ) =>
        {
            engine_error(Error::Forbidden)
        }
        Ok(command) => execute(engine, role, command),
        Err(reply) => reply,
    }
}

fn asset(path: &str) -> Option<(&'static str, &'static str)> {
    Some(match path {
        "/" => ("text/html", include_str!("../local/web/index.html")),
        "/viewer.css" => ("text/css", include_str!("../local/web/viewer.css")),
        "/viewer.mjs" => ("text/javascript", include_str!("../local/web/viewer.mjs")),
        "/adapter.mjs" => ("text/javascript", include_str!("../local/web/adapter.mjs")),
        _ => return None,
    })
}

fn serve(dir: &str, port: u16, viewer: bool) -> Reply {
    let tokens = match Tokens::load() {
        Ok(tokens) => tokens,
        Err(reply) => return reply,
    };
    let mut engine = match if viewer {
        Engine::open_read_only(dir)
    } else {
        Engine::open(dir)
    } {
        Ok(engine) => engine,
        Err(err) => return engine_error(err),
    };
    let server = match Server::http(("127.0.0.1", port)) {
        Ok(server) => server,
        Err(err) => return fail(500, "internal", &format!("Cannot bind HTTP server: {err}")),
    };
    let endpoint = if viewer { "/" } else { "/v1/execute" };
    eprintln!("Listening on http://{}{endpoint}", server.server_addr());
    for mut req in server.incoming_requests() {
        if viewer && req.method() == &Method::Get {
            if let Some((mime, content)) = asset(req.url()) {
                let response = Response::from_string(content)
                    .with_header(Header::from_bytes("Content-Type", format!("{mime}; charset=utf-8")).unwrap())
                    .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap())
                    .with_header(Header::from_bytes("X-Content-Type-Options", "nosniff").unwrap())
                    .with_header(Header::from_bytes("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'").unwrap());
                let _ = req.respond(response);
                continue;
            }
        }
        let (status, body) = handle(&mut req, &mut engine, &tokens, viewer);
        let mut response = Response::from_string(body.to_string())
            .with_status_code(status)
            .with_header(Header::from_bytes("Content-Type", "application/json").unwrap())
            .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap());
        if status == 401 {
            response.add_header(Header::from_bytes("WWW-Authenticate", "Bearer").unwrap());
        } else if status == 405 {
            response.add_header(Header::from_bytes("Allow", "POST").unwrap());
        }
        if let Err(err) = req.respond(response) {
            eprintln!("Response failed: {err}");
        }
    }
    fail(500, "internal", "Server stopped accepting connections")
}

fn run(args: &[String]) -> Reply {
    match args {
        [dir, action, rest @ ..] if action == "exec" && rest.len() <= 1 => {
            let command = match rest.first() {
                Some(arg) => parse(arg.as_bytes()),
                None => parse(io::stdin().lock()),
            };
            let command = match command {
                Ok(command) => command,
                Err(reply) => return reply,
            };
            match Engine::open(dir) {
                Ok(mut engine) => execute(&mut engine, Role::Owner, command),
                Err(err) => engine_error(err),
            }
        }
        [dir, action, path] if action == "import" || action == "export" => {
            let result = if action == "import" {
                Engine::open(dir).and_then(|mut engine| engine.import_from(Path::new(path)))
            } else {
                Engine::open_read_only(dir).and_then(|mut engine| engine.export_to(Path::new(path)))
            };
            match result {
                Ok(value) => (200, json!({"ok":true,"result":value})),
                Err(err) => engine_error(err),
            }
        }
        [dir, action] if matches!(action.as_str(), "serve" | "view") => {
            serve(dir, 7400, action == "view")
        }
        [dir, action, port] if matches!(action.as_str(), "serve" | "view") => match port.parse() {
            Ok(port) => serve(dir, port, action == "view"),
            Err(_) => fail(400, "invalid", "Expected a port between 0 and 65535"),
        },
        _ => fail(400, "invalid", "See context --help for usage"),
    }
}

fn main() -> ExitCode {
    let args: Vec<_> = env::args().skip(1).collect();
    if matches!(args.as_slice(), [flag] if flag == "--help" || flag == "-h") {
        println!("{HELP}");
        return ExitCode::SUCCESS;
    }
    let (status, body) = run(&args);
    println!("{body}");
    if status == 200 {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tiny_http::TestRequest;

    #[test]
    fn authenticate_before_executing_commands() {
        let dir = tempfile::tempdir().unwrap();
        let mut engine = Engine::open(dir.path()).unwrap();
        let tokens = Tokens {
            owner: "a".into(),
            guest: Some("b".into()),
        };
        let mut post = |headers: &[&str]| {
            let mut request = TestRequest::new()
                .with_path("/v1/execute")
                .with_method(Method::Post)
                .with_body(r#"{"op":"create","kind":"folder","name":"Meetings"}"#);
            for value in headers {
                request = request.with_header(Header::from_bytes("Authorization", *value).unwrap());
            }
            handle(&mut request.into(), &mut engine, &tokens, false).0
        };
        assert_eq!(post(&[]), 401);
        assert_eq!(post(&["Bearer x"]), 401);
        assert_eq!(post(&["Bearer b", "Bearer a"]), 401);
        assert_eq!(post(&["Bearer b"]), 403);
        assert_eq!(post(&["Bearer a"]), 200);
    }

    #[test]
    fn bound_input_even_without_a_declared_length() {
        assert!(matches!(parse(io::repeat(b' ')), Err((413, _))));
    }
}
