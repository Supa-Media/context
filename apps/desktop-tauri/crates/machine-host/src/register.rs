//! Asking the gateway to take this computer on, once.

use serde_json::{json, Value};
use std::io::Read;
use std::time::Duration;
use url::Url;

/// The person's own connection to Context, used only to register. Turning the switch on is their yes.
#[derive(Clone)]
pub struct Connection {
    pub endpoint: String,
    pub token: String,
}

/// What `context-machine key --json` printed.
#[derive(Debug, Clone, PartialEq)]
pub struct Key {
    pub public_key: String,
    pub facts: Value,
}

pub fn read_key(stdout: &str) -> Option<Key> {
    let value: Value = serde_json::from_str(stdout.trim()).ok()?;
    let key = value.get("publicKey")?.as_str()?;
    // 32 bytes in base64url.
    let good = key.len() == 43 && key.bytes().all(is_id_byte);
    let facts = value.get("facts").filter(|f| f.is_object());
    good.then(|| Key {
        public_key: key.to_owned(),
        facts: facts.cloned().unwrap_or_else(|| json!({})),
    })
}

fn is_id_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}

/// All three are needed to start the runner, so they are kept as one.
#[derive(Clone, PartialEq)]
pub struct Registration {
    pub socket_url: String,
    pub machine_id: String,
    pub grant: String,
}

impl Registration {
    /// As the Electron app stored it: the socket, the id and the grant, a line each.
    pub fn from_stored(stored: &str) -> Option<Self> {
        let mut parts = stored.splitn(3, '\n').map(str::to_owned);
        let (socket_url, machine_id, grant) = (parts.next()?, parts.next()?, parts.next()?);
        let whole = !socket_url.is_empty() && !machine_id.is_empty() && !grant.is_empty();
        whole.then_some(Self {
            socket_url,
            machine_id,
            grant,
        })
    }

    pub fn to_stored(&self) -> String {
        format!("{}\n{}\n{}", self.socket_url, self.machine_id, self.grant)
    }

    /// The socket must be on the gateway this computer is connected to: the grant is sent there on the first dial.
    fn from_answer(answer: &Value, endpoint: &Url) -> Option<Self> {
        let text = |name: &str| answer.get(name).and_then(Value::as_str);
        let machine_id = text("machineId")?;
        let grant = text("grant")?;
        let socket = Url::parse(text("socketUrl")?).ok()?;
        let good_id = (1..=80).contains(&machine_id.len())
            && machine_id
                .bytes()
                .all(|b| is_id_byte(b) || b == b'.' || b == b':');
        // A line break would move the parts of what is stored.
        let good_grant = grant.len() >= 16 && !grant.contains(char::is_control);
        let same_place = socket.host() == endpoint.host()
            && socket.port_or_known_default() == endpoint.port_or_known_default();
        let private = socket.scheme() == "wss" || (socket.scheme() == "ws" && is_local(&socket));
        (good_id && good_grant && same_place && private).then(|| Self {
            socket_url: socket.into(),
            machine_id: machine_id.to_owned(),
            grant: grant.to_owned(),
        })
    }
}

fn is_local(url: &Url) -> bool {
    matches!(url.host_str(), Some("localhost" | "127.0.0.1"))
}

/// Never sent in the clear, and never to a path the endpoint chose.
fn gateway_url(endpoint: &Url, path: &str) -> Option<Url> {
    let private =
        endpoint.scheme() == "https" || (endpoint.scheme() == "http" && is_local(endpoint));
    let origin = Url::parse(&endpoint.origin().ascii_serialization()).ok()?;
    private.then(|| origin.join(path).ok())?
}

pub enum Answer {
    Registered(Registration),
    /// The gateway does not take this token.
    Refused,
    /// This sign-in may not do that. Asking again gives the same answer.
    NotAllowed,
    NotNow,
}

/// Gives a computer's grant back to the gateway it came from. True once Context says it is dead: ended now, or not
/// known there any more.
pub fn leave(registration: &Registration) -> bool {
    let sent = leave_url(&registration.socket_url).and_then(|url| {
        let http = client(Duration::from_secs(10))?;
        http.post(url).bearer_auth(&registration.grant).send().ok()
    });
    sent.is_some_and(|answer| answer.status().is_success() || answer.status().as_u16() == 401)
}

fn leave_url(socket: &str) -> Option<Url> {
    let origin = socket
        .strip_prefix("ws")
        .map(|rest| format!("http{rest}"))?;
    gateway_url(&Url::parse(&origin).ok()?, "/machines/leave")
}

fn client(limit: Duration) -> Option<reqwest::blocking::Client> {
    reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(limit)
        .build()
        .ok()
}

/// The machine's name as Tex shows it.
fn name(computer: &str) -> String {
    let clean: String = computer.chars().filter(|c| !c.is_control()).collect();
    let name: String = clean.trim().chars().take(60).collect();
    if name.is_empty() {
        "This Mac".into()
    } else {
        name
    }
}

pub fn register(connection: &Connection, key: &Key, computer: &str) -> Answer {
    try_register(connection, key, computer).unwrap_or(Answer::NotNow)
}

fn try_register(connection: &Connection, key: &Key, computer: &str) -> Option<Answer> {
    let endpoint = Url::parse(&connection.endpoint).ok()?;
    let http = client(Duration::from_secs(20))?;
    // Exactly these three: the gateway refuses any other field.
    let body = json!({ "publicKey": key.public_key, "name": name(computer), "facts": key.facts });
    let response = http
        .post(gateway_url(&endpoint, "/machines/register")?)
        .bearer_auth(&connection.token)
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .ok()?;
    let status = response.status().as_u16();
    let mut bytes = Vec::new();
    response.take(64 * 1024).read_to_end(&mut bytes).ok()?;
    // Not JSON: a proxy or a sign-in page, which knows nothing about this person's connection.
    let answer: Value = serde_json::from_slice(&bytes).ok()?;
    match status {
        200..=299 => Registration::from_answer(&answer, &endpoint).map(Answer::Registered),
        401 => Some(Answer::Refused),
        403 => Some(Answer::NotAllowed),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

    #[test]
    fn a_grant_is_only_taken_for_the_gateway_that_gave_it() {
        let endpoint = Url::parse("https://gateway.example/mcp").unwrap();
        let answer = |change: Value| {
            let mut answer = json!({
                "machineId": "m-1", "grant": "fake-grant-0123456789", "socketUrl": "wss://gateway.example/s",
            });
            let fields = change.as_object().unwrap().clone();
            answer.as_object_mut().unwrap().extend(fields);
            Registration::from_answer(&answer, &endpoint)
        };
        let good = answer(json!({})).unwrap();
        assert!(Registration::from_stored(&good.to_stored()) == Some(good));
        for bad in [
            json!({ "socketUrl": "wss://evil.example/s" }),
            json!({ "socketUrl": "wss://gateway.example:444/s" }),
            json!({ "socketUrl": "wss://gateway.example@evil.example/s" }),
            json!({ "socketUrl": "ws://gateway.example/s" }),
            json!({ "grant": "short" }),
            json!({ "grant": "fake-grant\n0123456789" }),
            json!({ "machineId": "../m" }),
            json!({ "machineId": "" }),
        ] {
            assert!(answer(bad.clone()).is_none(), "{bad}");
        }
    }

    #[test]
    fn registering_goes_to_the_gateways_origin_and_never_in_the_clear() {
        let url = |endpoint: &str| {
            gateway_url(&Url::parse(endpoint).unwrap(), "/machines/register").map(String::from)
        };
        assert_eq!(
            url("https://gateway.example/mcp?x=1").unwrap(),
            "https://gateway.example/machines/register"
        );
        assert_eq!(url("http://gateway.example/mcp"), None);
        assert!(url("http://localhost:8787/mcp").is_some());
        // The grant goes back the same way.
        assert_eq!(
            leave_url("wss://gateway.example/s?x=1").unwrap().as_str(),
            "https://gateway.example/machines/leave"
        );
        assert_eq!(leave_url("ws://gateway.example/s"), None);
    }

    #[test]
    fn what_the_runner_and_the_computer_say_is_checked() {
        assert!(read_key(&format!(r#"{{"publicKey":"{KEY}"}}"#)).is_some());
        assert_eq!(read_key(r#"{"publicKey":"short"}"#), None);
        assert_eq!(name("Mac\u{7}\n"), "Mac");
        assert_eq!(name(" "), "This Mac");
        assert_eq!(name(&"x".repeat(99)).len(), 60);
        // Stored before the id was kept: not enough to start with.
        assert!(Registration::from_stored("wss://gateway.example/s\ngrant").is_none());
    }
}
