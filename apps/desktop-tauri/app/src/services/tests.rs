use std::cell::Cell;
use std::net::TcpListener;
use std::sync::Mutex;
use std::time::Duration;

use context_connection::MemoryStore;
use context_desktop_bridge::BridgeEvent;

use super::*;
use crate::flags::{A_FOLDER, PREVIEW};

const RELEASED: &str = "lc.context.desktop";
const CONTEXT: &str = "https://mcp.context.lc";
const PAGE: Option<&str> = Some(DEFAULT_CONSOLE_URL);

fn launch(identifier: &str, args: &[&str], page: Option<&str>) -> Flags {
    let env = |key: &str| {
        (key == "CONTEXT_DESKTOP_UI_URL")
            .then(|| page.map(str::to_owned))
            .flatten()
    };
    Flags::read(args.iter().map(|arg| arg.to_string()), env, identifier).unwrap()
}

/// A connection to `address`, or to one that moves between two questions.
struct Connected {
    address: &'static str,
    then: &'static str,
    refused: Mutex<Vec<String>>,
}

impl Connected {
    fn to(address: &'static str) -> Arc<Self> {
        Self::moving(address, address)
    }
    fn moving(address: &'static str, then: &'static str) -> Arc<Self> {
        Arc::new(Self {
            address,
            then,
            refused: Mutex::default(),
        })
    }
}

#[async_trait]
impl TokenSource for Connected {
    fn base_url(&self) -> Option<String> {
        Some(self.address.to_owned())
    }
    fn scope(&self) -> Option<String> {
        Some("fake-scope".to_owned())
    }
    async fn token(&self) -> Option<String> {
        Some("fake-token".to_owned())
    }
    async fn credential(&self) -> Option<Credential> {
        Some(Credential {
            base_url: self.then.to_owned(),
            token: "fake-token".to_owned(),
            scope: "fake-scope".to_owned(),
            owner: serde_json::from_value(serde_json::json!({ "connection": "fake" })).unwrap(),
        })
    }
    fn owner(&self) -> Option<Owner> {
        serde_json::from_value(serde_json::json!({ "connection": "fake" })).ok()
    }
    async fn refused(&self, token: &str) {
        self.refused.lock().unwrap().push(token.to_owned());
    }
}

struct Nobody;

impl EventSink for Nobody {
    fn emit(&self, _event: BridgeEvent) {}
}

fn plumbing(flags: Flags, folder: &Path, tokens: Arc<dyn TokenSource>) -> Plumbing {
    Plumbing {
        data_dir: folder.into(),
        settings: Arc::new(SettingsStore::open(folder)),
        tokens,
        machine_grant: Arc::<MemoryStore>::default(),
        flags,
        audio_key: Arc::<MemoryStore>::default(),
        events: Arc::new(Nobody),
    }
}

/// Whether [`messages`] went to the person's Messages, which it is not given.
fn opens(flags: Flags, mac: bool) -> bool {
    let folder = tempfile::tempdir().unwrap();
    let opened = Cell::new(false);
    let service = messages(
        &plumbing(flags, folder.path(), Connected::to(CONTEXT)),
        mac,
        || {
            opened.set(true);
            None
        },
    );
    assert!(service.is_none());
    opened.get()
}

#[test]
fn the_preview_as_installed_reads_messages_and_only_on_a_mac() {
    assert!(opens(launch(PREVIEW, &[], PAGE), true));
    assert!(!opens(launch(PREVIEW, &[], PAGE), false));
}

#[test]
fn the_released_app_never_opens_messages() {
    assert!(!opens(launch(RELEASED, &[], PAGE), true));
}

#[test]
fn a_preview_started_any_other_way_never_opens_messages() {
    for args in [["--fake-signals"], [A_FOLDER]] {
        assert!(!opens(launch(PREVIEW, &args, PAGE), true), "{args:?}");
    }
    for page in [
        "https://example.test/console",
        "https://context.lc.example.test/console",
        "https://context.lc:8443/console",
        "http://localhost:8081",
    ] {
        assert!(!opens(launch(PREVIEW, &[], Some(page)), true), "{page}");
    }
}

#[test]
fn messages_has_a_connection_only_to_contexts_own_server() {
    tauri::async_runtime::block_on(async {
        for address in [CONTEXT, "https://mcp.context.lc/"] {
            let ours = ContextOnly(Connected::to(address));
            assert_eq!(ours.base_url().as_deref(), Some(address));
            assert_eq!(ours.token().await.as_deref(), Some("fake-token"));
            assert!(ours.scope().is_some() && ours.owner().is_some());
        }
        for address in [
            "https://mcp.example.test",
            "https://mcp.context.lc.example.test",
            "https://mcp.context.lc@example.test",
            // A name in the address, in two parts so it does not read as an email.
            concat!("https://someone", "@mcp.context.lc"),
            "https://mcp.context.lc:8443",
            "http://mcp.context.lc",
            "http://127.0.0.1:8787",
            "not an address",
        ] {
            let other = ContextOnly(Connected::to(address));
            assert_eq!(other.base_url(), None, "{address}");
            assert_eq!(other.token().await, None, "{address}");
            assert!(other.credential().await.is_none(), "{address}");
            assert!(other.scope().is_none() && other.owner().is_none());
        }
    });
}

#[test]
fn a_connection_that_moved_between_two_questions_gives_no_token() {
    let moved = ContextOnly(Connected::moving(CONTEXT, "https://mcp.example.test"));
    assert!(moved.base_url().is_some());
    assert_eq!(tauri::async_runtime::block_on(moved.token()), None);
}

#[test]
fn a_refused_token_is_still_passed_on() {
    let inner = Connected::to(CONTEXT);
    tauri::async_runtime::block_on(ContextOnly(inner.clone()).refused("fake-token"));
    assert_eq!(*inner.refused.lock().unwrap(), ["fake-token"]);
}

/// The whole service, on made-up Messages, connected to a server on this
/// computer. The line would take that address, so only the rule keeps it shut.
#[test]
fn the_running_service_never_calls_another_server() {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    server.set_nonblocking(true).unwrap();
    let address = format!("http://{}", server.local_addr().unwrap()).leak();
    let folder = tempfile::tempdir().unwrap();
    let service = messages(
        &plumbing(
            launch(PREVIEW, &[], PAGE),
            folder.path(),
            Connected::to(address),
        ),
        true,
        || Some(Library::at(folder.path())),
    )
    .expect("the preview has the service");
    assert!(
        service.status().enabled,
        "reading is on, so the line would open"
    );
    std::thread::sleep(Duration::from_millis(1500));
    assert!(server.accept().is_err(), "it called the other server");
}
