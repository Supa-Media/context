use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use context_connection::{Credential, Owner};
use serde_json::json;

use super::*;

/// Made-up Messages.
struct Fake {
    permission: Mutex<Permission>,
    asked: AtomicUsize,
    /// Turned off by the person while this is read.
    turn_off: Mutex<Option<Arc<SettingsStore>>>,
}

impl Reader for Fake {
    fn permission(&self) -> Permission {
        *lock(&self.permission)
    }
    fn account(&self) -> Option<String> {
        Some("P:+15550104410".into())
    }
    fn answer(&self, op: &str, args: Value) -> Result<Value, Refused> {
        self.asked.fetch_add(1, Ordering::SeqCst);
        if let Some(settings) = lock(&self.turn_off).take() {
            settings.update(|s| s.messages_backup = false).unwrap();
        }
        match self.permission() {
            Permission::Granted => Ok(json!({ "op": op, "args": args })),
            _ => Err(Refused::NoPermission),
        }
    }
}

struct Tokens(AtomicBool);

#[async_trait]
impl TokenSource for Tokens {
    fn base_url(&self) -> Option<String> {
        // Nothing listens here, and nothing outside this machine is asked.
        self.0
            .load(Ordering::SeqCst)
            .then(|| "https://127.0.0.1:9".into())
    }
    fn scope(&self) -> Option<String> {
        None
    }
    async fn token(&self) -> Option<String> {
        Some("made-up".into())
    }
    async fn credential(&self) -> Option<Credential> {
        None
    }
    fn owner(&self) -> Option<Owner> {
        None
    }
    async fn refused(&self, _token: &str) {}
}

#[derive(Default)]
struct Told(Mutex<Vec<ImessageStatus>>);

impl EventSink for Told {
    fn emit(&self, event: BridgeEvent) {
        if let BridgeEvent::Imessage(status) = event {
            lock(&self.0).push(status);
        }
    }
}

/// Texting, on a Mac where macOS says no the first time.
#[derive(Default)]
struct Texting(Mutex<ImessageSending>);

#[async_trait]
impl Sending for Texting {
    fn state(&self) -> ImessageSending {
        *lock(&self.0)
    }
    async fn set_enabled(&self, enabled: bool) -> Result<(), &'static str> {
        let mut state = lock(&self.0);
        if enabled && state.automation == FullDiskAccess::Unknown {
            state.automation = FullDiskAccess::Denied;
            return Err("needs_automation");
        }
        *state = ImessageSending {
            enabled,
            automation: FullDiskAccess::Granted,
        };
        Ok(())
    }
}

struct World {
    messages: Messages,
    reader: Arc<Fake>,
    tokens: Arc<Tokens>,
    told: Arc<Told>,
    settings: Arc<SettingsStore>,
    dir: tempfile::TempDir,
}

fn world(permission: Permission) -> World {
    let dir = tempfile::tempdir().unwrap();
    let settings = Arc::new(SettingsStore::open(dir.path()));
    let reader = Arc::new(Fake {
        permission: Mutex::new(permission),
        asked: AtomicUsize::new(0),
        turn_off: Mutex::default(),
    });
    let tokens = Arc::new(Tokens(AtomicBool::new(true)));
    let told = Arc::new(Told::default());
    let messages = Messages::start(
        Setup {
            data_dir: dir.path(),
            host: "Sams-MacBook-Pro.local",
            settings: settings.clone(),
            tokens: tokens.clone(),
            events: told.clone(),
            reader: reader.clone(),
            ops: Ops::new(),
            sending: Arc::new(Texting::default()),
        },
        &Handle::current(),
    );
    World {
        messages,
        reader,
        tokens,
        told,
        settings,
        dir,
    }
}

impl World {
    fn phase(&self) -> MessagesLivePhase {
        self.messages.status().live.unwrap().phase
    }
    async fn ask(&self) -> Result<Value, &'static str> {
        let held = self.messages.held.clone();
        held.answer("texts.list", json!({ "limit": 1 }))
            .await
            .map_err(|error| {
                assert_eq!(error.message, None, "a refusal is a code and nothing else");
                error.code
            })
    }
}

#[tokio::test]
async fn an_ask_is_answered_only_while_the_switch_is_on() {
    let world = world(Permission::Granted);
    assert_eq!(
        world.ask().await,
        Ok(json!({ "op": "texts.list", "args": { "limit": 1 } }))
    );
    world.messages.set_enabled(false).await.unwrap();
    assert_eq!(world.ask().await, Err("off"));
    assert_eq!(world.reader.asked.load(Ordering::SeqCst), 1);
    assert_eq!(world.phase(), MessagesLivePhase::Off);
    assert!(
        !SettingsStore::open(world.dir.path()).get().messages_backup,
        "the choice outlives the app"
    );

    world.messages.set_enabled(true).await.unwrap();
    assert!(world.ask().await.is_ok());
}

#[tokio::test]
async fn an_answer_read_while_it_was_turned_off_is_not_said() {
    let world = world(Permission::Granted);
    *lock(&world.reader.turn_off) = Some(world.settings.clone());
    assert_eq!(world.ask().await, Err("off"));
}

#[tokio::test]
async fn why_it_cannot_be_read_is_told_to_both() {
    let world = world(Permission::Denied);
    assert_eq!(world.ask().await, Err("no_permission"));
    assert_eq!(world.phase(), MessagesLivePhase::NeedsPermission);
    assert_eq!(world.messages.status().permission, FullDiskAccess::Denied);
    *lock(&world.reader.permission) = Permission::Unknown;
    assert_eq!(world.phase(), MessagesLivePhase::NoMessages);
}

#[tokio::test]
async fn the_line_decides_the_rest() {
    let world = world(Permission::Granted);
    for (state, phase) in [
        (State::Online, MessagesLivePhase::Online),
        (State::Offline, MessagesLivePhase::Offline),
        (State::SignedOut, MessagesLivePhase::NotConnected),
        (State::NotAllowed, MessagesLivePhase::NotAllowed),
    ] {
        *lock(&world.messages.held.line) = state;
        assert_eq!(world.phase(), phase);
    }
    *lock(&world.messages.held.line) = State::Online;
    world.tokens.0.store(false, Ordering::SeqCst);
    assert_eq!(world.phase(), MessagesLivePhase::NotConnected);
}

#[tokio::test]
async fn texting_has_its_own_switch_and_the_page_hears_what_macos_said() {
    let world = world(Permission::Granted);
    let sending = || world.messages.status().sending.unwrap();
    assert!(world.messages.status().enabled && !sending().enabled);

    let refused = world.messages.set_sending(true).await;
    assert_eq!(refused, Err("needs_automation".into()));
    assert_eq!(sending().automation, FullDiskAccess::Denied);
    assert_eq!(lock(&world.told.0).last().unwrap().sending, Some(sending()));

    world.messages.set_sending(true).await.unwrap();
    world.messages.set_enabled(false).await.unwrap();
    assert!(sending().enabled, "reading off leaves texting as it was");
    assert!(world.ask().await.is_err());
}

#[tokio::test(start_paused = true)]
async fn the_page_hears_of_a_change_once_and_never_the_whole_account() {
    let world = world(Permission::Denied);
    tokio::time::sleep(LOOK_EVERY * 3).await;
    *lock(&world.reader.permission) = Permission::Granted;
    tokio::time::sleep(LOOK_EVERY * 3).await;
    let told = lock(&world.told.0).clone();
    let live: Vec<_> = told
        .iter()
        .map(|status| status.live.clone().unwrap())
        .collect();
    assert_eq!(
        live.first().unwrap().phase,
        MessagesLivePhase::NeedsPermission
    );
    assert_eq!(live.first().unwrap().account, None);
    assert_eq!(live.last().unwrap().phase, MessagesLivePhase::Offline);
    assert_eq!(live.last().unwrap().account.as_deref(), Some("+1 ••• 4410"));
    assert_eq!(
        live.last().unwrap().machine.as_deref(),
        Some("Sams MacBook Pro")
    );
    assert!(live.windows(2).all(|pair| pair[0] != pair[1]), "{live:?}");
}

#[test]
fn a_clock_that_ran_on_without_the_app_means_the_mac_slept() {
    let ran = LOOK_EVERY;
    assert!(!slept(ran, ran + Duration::from_secs(2)));
    assert!(slept(ran, ran + Duration::from_secs(3_600)));
    // Set back by hand, or by the network: nothing to do.
    assert!(!slept(ran, Duration::ZERO));
}
