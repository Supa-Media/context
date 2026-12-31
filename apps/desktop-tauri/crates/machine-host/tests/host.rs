#![cfg(unix)]
//! A shell script stands in for the runner, and a socket for the gateway.

use context_machine_host::*;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tempfile::{tempdir, TempDir};

const GRANT: &str = "fake-grant-0123456789";
const KEY: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const ONLINE: &str = r#"echo '{"state":"online","slots":4,"busy":1}'"#;
/// Stays up until it is told to stop.
const STAY: &str = "trap 'echo stopped >> $T/log; exit 0' TERM; while :; do sleep 0.02; done";

#[derive(Clone, Default)]
struct Keychain(Arc<Mutex<Option<String>>>);

impl GrantStore for Keychain {
    fn read(&self) -> Option<String> {
        self.0.lock().unwrap().clone()
    }
    fn write(&self, grant: &str) {
        *self.0.lock().unwrap() = Some(grant.into());
    }
    fn clear(&self) {
        *self.0.lock().unwrap() = None;
    }
}

#[derive(Clone)]
struct Fake {
    on_mains: Arc<AtomicBool>,
    holds: Arc<AtomicUsize>,
}

struct Hold(Arc<AtomicUsize>);

impl Drop for Hold {
    fn drop(&mut self) {
        self.0.fetch_sub(1, SeqCst);
    }
}

impl context_machine_host::Hold for Hold {}

impl Computer for Fake {
    fn name(&self) -> String {
        "Ada's MacBook Pro".into()
    }
    fn on_mains(&self) -> bool {
        self.on_mains.load(SeqCst)
    }
    fn hold_awake(&self) -> Option<Box<dyn context_machine_host::Hold>> {
        self.holds.fetch_add(1, SeqCst);
        Some(Box::new(Hold(self.holds.clone())))
    }
}

struct Rig {
    dir: TempDir,
    keychain: Keychain,
    computer: Fake,
    /// What was posted to register, headers first.
    posts: Arc<Mutex<Vec<String>>>,
    refused: Arc<Mutex<Vec<String>>>,
    /// Whether the runner's own system service is set up here.
    service: Arc<AtomicBool>,
    endpoint: String,
}

impl Rig {
    /// `answer` is the status and body of every register call; `{host}` in it is the gateway's own.
    fn new(answer: (u16, &str)) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let host = listener.local_addr().unwrap().to_string();
        let (status, body) = (answer.0, answer.1.replace("{host}", &host));
        let posts = Arc::new(Mutex::new(vec![]));
        let heard = posts.clone();
        std::thread::spawn(move || {
            for socket in listener.incoming() {
                let mut socket = socket.unwrap();
                let mut reader = BufReader::new(socket.try_clone().unwrap());
                let mut post = String::new();
                while !post.ends_with("\r\n\r\n") && reader.read_line(&mut post).unwrap() > 0 {}
                let length = post.lines().find_map(|l| {
                    l.to_lowercase()
                        .strip_prefix("content-length: ")?
                        .parse()
                        .ok()
                });
                let mut sent = vec![0; length.unwrap_or(0)];
                reader.read_exact(&mut sent).unwrap();
                heard
                    .lock()
                    .unwrap()
                    .push(post + &String::from_utf8(sent).unwrap());
                let length = body.len();
                let answer = format!("HTTP/1.1 {status} X\r\ncontent-length: {length}\r\nconnection: close\r\n\r\n{body}");
                socket.write_all(answer.as_bytes()).unwrap();
            }
        });
        Self {
            dir: tempdir().unwrap(),
            keychain: Keychain::default(),
            computer: Fake {
                on_mains: Arc::new(true.into()),
                holds: Arc::default(),
            },
            posts,
            refused: Arc::default(),
            service: Arc::default(),
            endpoint: format!("http://{host}/mcp"),
        }
    }

    fn registering() -> Self {
        Self::new((
            200,
            r#"{"machineId":"m-1","grant":"fake-grant-0123456789","socketUrl":"ws://{host}/s"}"#,
        ))
    }

    /// `run` is what the runner does when it is started, after it has noted its arguments and its grant.
    fn open(&self, run: &str) -> MachineHost {
        self.open_with(run, restart_after)
    }

    fn open_with(&self, run: &str, restart_after: fn(u32) -> Duration) -> MachineHost {
        let script = self.dir.path().join("runner");
        let text = format!(
            "#!/bin/sh\nT={}\necho \"$*\" >> $T/log\n[ \"$1\" = lead ] && shift\nif [ \"$1\" = key ]; then echo '{{\"publicKey\":\"{KEY}\",\"facts\":{{\"cores\":8}}}}'; exit; fi\necho '{{\"state\":\"starting\"}}'\nsleep 0.05\ncat $5 >> $T/grants; echo >> $T/grants; ls -l $5 | cut -c1-10 >> $T/modes\n{run}\n",
            self.dir.path().display()
        );
        fs::write(&script, text).unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
        self.open_program(Some(script), restart_after)
    }

    fn open_program(
        &self,
        path: Option<PathBuf>,
        restart_after: fn(u32) -> Duration,
    ) -> MachineHost {
        let endpoint = self.endpoint.clone();
        let refused = self.refused.clone();
        let service = self.service.clone();
        let config = Config {
            program: path.map(|path| Program {
                path,
                leading: vec!["lead".into()],
            }),
            data_dir: self.data(),
            grants: Box::new(self.keychain.clone()),
            computer: Box::new(self.computer.clone()),
            connection: Box::new(move || {
                Some(Connection {
                    endpoint: endpoint.clone(),
                    token: "console-token".into(),
                })
            }),
            refused: Box::new(move |token| refused.lock().unwrap().push(token.into())),
            path: Box::new(|| "/usr/bin:/bin".into()),
            service_here: Box::new(move || service.load(SeqCst)),
            restart_after,
        };
        MachineHost::open(config, |_| ()).unwrap()
    }

    fn data(&self) -> PathBuf {
        self.dir.path().join("machine")
    }

    fn read(&self, name: &str) -> String {
        fs::read_to_string(self.dir.path().join(name)).unwrap_or_default()
    }

    fn runs(&self) -> usize {
        self.read("log")
            .lines()
            .filter(|l| l.starts_with("lead run"))
            .count()
    }

    /// What was asked of the gateway, in order: `register` or `leave`.
    fn asked(&self) -> Vec<String> {
        let posts = self.posts.lock().unwrap();
        let path = |p: &String| p.split(' ').nth(1).unwrap().replace("/machines/", "");
        posts.iter().map(path).collect()
    }

    fn grant_folders(&self) -> usize {
        let folder = |e: &fs::DirEntry| e.file_name().to_string_lossy().starts_with("grant-");
        fs::read_dir(self.data())
            .unwrap()
            .flatten()
            .filter(folder)
            .count()
    }
}

fn until(what: &str, check: impl Fn() -> bool) {
    let end = Instant::now() + Duration::from_secs(10);
    while !check() {
        assert!(Instant::now() < end, "never happened: {what}");
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn soon(_: u32) -> Duration {
    Duration::from_millis(50)
}

#[test]
fn turning_it_on_registers_once_and_starts_the_runner() {
    let rig = Rig::registering();
    let host = rig.open(&format!("{ONLINE}\n{STAY}"));
    assert_eq!(host.set_enabled(true).state, RunState::Starting);
    until("online", || host.status().state == RunState::Online);
    let status = host.status();
    assert_eq!((status.slots, status.busy, status.awake), (4, 1, true));
    assert_eq!(host.machine_id().unwrap(), "m-1");

    let post = rig.posts.lock().unwrap()[0].clone();
    assert!(post.starts_with("POST /machines/register HTTP"));
    assert!(post.contains("authorization: Bearer console-token"));
    let body: serde_json::Value =
        serde_json::from_str(post.split("\r\n\r\n").nth(1).unwrap()).unwrap();
    let want = serde_json::json!({ "publicKey": KEY, "name": "Ada's MacBook Pro", "facts": { "cores": 8 } });
    assert_eq!(body, want);

    // The runner got the grant from a file only this account can read, which is gone now, and from nowhere else.
    assert_eq!(rig.read("grants"), format!("{GRANT}\n"));
    assert_eq!(rig.read("modes"), "-rw-------\n");
    assert_eq!(rig.grant_folders(), 0);
    let log = rig.read("log");
    assert!(
        !log.contains(GRANT)
            && log.contains("--machine-id m-1 --status-json --no-keep-awake --stop-with-stdin"),
        "{log}"
    );

    let off = host.set_enabled(false);
    assert_eq!(
        (off.state, off.enabled, off.awake, off.available),
        (RunState::Off, false, false, true)
    );
    assert!(rig.read("log").ends_with("stopped\n"));
    assert_eq!(rig.computer.holds.load(SeqCst), 0);

    // The kept grant is used the next time, by this app or the next one to open.
    drop(host);
    let host = rig.open(&format!("{ONLINE}\n{STAY}"));
    assert_eq!(host.machine_id().unwrap(), "m-1");
    host.resume();
    until("online again", || host.status().state == RunState::Online);
    assert_eq!(rig.posts.lock().unwrap().len(), 1);
    host.shutdown();
    assert_eq!(rig.read("log").matches("stopped").count(), 2);
}

#[test]
fn a_computer_disconnected_on_the_tex_page_stays_disconnected() {
    let rig = Rig::registering();
    let host = rig.open_with("exit 3", soon);
    host.set_enabled(true);
    until("told it was disconnected", || {
        host.status().state == RunState::Failed
    });
    let status = host.status();
    assert!(!status.enabled && status.message.unwrap().contains("disconnected"));
    assert_eq!((rig.keychain.read(), host.machine_id()), (None, None));
    std::thread::sleep(Duration::from_millis(300));
    drop(host);
    // Opening the app again is not a person asking for it.
    let host = rig.open_with(&format!("{ONLINE}\n{STAY}"), soon);
    assert!(!host.resume().enabled);
    assert_eq!((rig.runs(), rig.posts.lock().unwrap().len()), (1, 1));
    // Turning it on is.
    host.set_enabled(true);
    until("online", || host.status().state == RunState::Online);
    assert_eq!(rig.posts.lock().unwrap().len(), 2);
}

#[test]
fn a_grant_that_does_not_fit_the_key_is_replaced_and_a_crash_is_started_again() {
    let rig = Rig::registering();
    let host = rig.open_with("n=$(grep -c . $T/modes); [ $n = 1 ] && exit 4; [ $n = 2 ] && kill -9 $$\necho '{\"state\":\"online\"}'\nsleep 0.1", soon);
    host.set_enabled(true);
    until("three starts", || rig.runs() >= 3);
    assert_eq!(rig.posts.lock().unwrap().len(), 2);
    host.set_enabled(false);
    let runs = rig.runs();
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(rig.runs(), runs, "off means off");
    assert_eq!(rig.grant_folders(), 0);
}

#[test]
fn two_copies_do_not_push_each_other_out_all_day() {
    let rig = Rig::registering();
    let host = rig.open_with("exit 5", soon);
    host.set_enabled(true);
    until("offline", || host.status().state == RunState::Offline);
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(rig.runs(), 1);
    assert!(rig.keychain.read().is_some());
}

#[test]
fn a_token_the_gateway_refuses_is_handed_back_and_tried_once_more() {
    let rig = Rig::new((401, r#"{"error":"invalid_token"}"#));
    let host = rig.open(STAY);
    host.set_enabled(true);
    until("an answer", || host.status().state == RunState::Failed);
    assert_eq!(rig.posts.lock().unwrap().len(), 2);
    assert_eq!(*rig.refused.lock().unwrap(), ["console-token"; 2]);

    let rig = Rig::new((403, r#"{"error":"insufficient_scope"}"#));
    let host = rig.open(STAY);
    host.set_enabled(true);
    until("an answer", || host.status().state == RunState::Failed);
    assert_eq!(rig.posts.lock().unwrap().len(), 1);
    assert!(rig.refused.lock().unwrap().is_empty());
}

#[test]
fn a_gateway_that_cannot_help_starts_nothing_and_keeps_nothing() {
    let cases = [
        ((401, r#"{"error":"invalid_token"}"#), RunState::Failed),
        ((403, "<html>wifi</html>"), RunState::Offline),
        (
            (
                200,
                r#"{"machineId":"m-1","grant":"fake-grant-0123456789","socketUrl":"wss://evil.example/s"}"#,
            ),
            RunState::Offline,
        ),
        ((500, "{}"), RunState::Offline),
    ];
    for (answer, state) in cases {
        let rig = Rig::new(answer);
        let host = rig.open(STAY);
        host.set_enabled(true);
        until("an answer", || host.status().state != RunState::Starting);
        assert_eq!(host.status().state, state, "{answer:?}");
        assert!(host.status().message.is_some() && !host.status().awake);
        assert_eq!((rig.runs(), rig.keychain.read()), (0, None));
    }
}

#[test]
fn turning_it_off_while_it_is_starting_means_it_never_starts() {
    let rig = Rig::registering();
    let host = rig.open(STAY);
    for _ in 0..5 {
        host.set_enabled(true);
        assert_eq!(host.set_enabled(false).state, RunState::Off);
    }
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!((rig.runs(), host.status().state), (0, RunState::Off));
}

fn left_to_the_service(rig: &Rig, host: &MachineHost) {
    until("its pairing given back", || rig.keychain.read().is_none());
    let status = host.status();
    assert_eq!(status.state, RunState::Failed);
    assert!(status.message.unwrap().contains("already set up"));
    until("its key gone", || !rig.data().join("key").exists());
    assert_eq!(
        (rig.asked().last().unwrap().as_str(), host.machine_id()),
        ("leave", None)
    );
    let post = rig.posts.lock().unwrap().last().unwrap().to_lowercase();
    assert!(post.contains(&format!("authorization: bearer {GRANT}")));
    let runs = rig.runs();
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(rig.runs(), runs, "no other start");
}

#[test]
fn turned_on_beside_the_system_service_it_starts_nothing() {
    let rig = Rig::registering();
    rig.service.store(true, SeqCst);
    let host = rig.open_with(&format!("{ONLINE}\n{STAY}"), soon);
    let status = host.set_enabled(true);
    assert_eq!(status.state, RunState::Failed);
    assert!(status.message.unwrap().contains("already set up"));
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!((rig.runs(), rig.asked().len()), (0, 0));
    // The service removed, turning it on works again.
    rig.service.store(false, SeqCst);
    host.set_enabled(true);
    until("online", || host.status().state == RunState::Online);
}

#[test]
fn left_on_beside_the_system_service_it_starts_nothing_and_gives_its_pairing_back() {
    let rig = Rig::registering();
    let host = rig.open(&format!("{ONLINE}\n{STAY}"));
    host.set_enabled(true);
    until("online", || host.status().state == RunState::Online);
    drop(host);
    fs::write(rig.data().join("key"), "fake").unwrap();
    rig.service.store(true, SeqCst);
    let host = rig.open_with(&format!("{ONLINE}\n{STAY}"), soon);
    host.resume();
    left_to_the_service(&rig, &host);
    assert_eq!(rig.runs(), 1);
}

#[test]
fn a_retry_after_the_system_service_is_set_up_starts_nothing() {
    let rig = Rig::registering();
    let host = rig.open_with("exit 1", soon);
    host.set_enabled(true);
    until("a start and a retry", || rig.runs() >= 2);
    rig.service.store(true, SeqCst);
    left_to_the_service(&rig, &host);
}

#[test]
fn a_running_runner_stops_once_its_job_is_done_and_the_system_service_is_there() {
    let rig = Rig::registering();
    let host = rig.open(&format!(
        "{ONLINE}\nwhile [ ! -f $T/more ]; do sleep 0.02; done\necho '{{\"state\":\"online\",\"busy\":2}}'\nwhile [ ! -f $T/done ]; do sleep 0.02; done\necho '{{\"state\":\"online\",\"busy\":0}}'\n{STAY}"
    ));
    host.set_enabled(true);
    until("busy", || host.status().busy == 1);
    rig.service.store(true, SeqCst);
    // It looks for the service at each line the runner says, so one that says it is busy has to come after it.
    fs::write(rig.dir.path().join("more"), "").unwrap();
    until("busier", || host.status().busy == 2);
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(host.status().state, RunState::Online, "a job is let finish");
    fs::write(rig.dir.path().join("done"), "").unwrap();
    left_to_the_service(&rig, &host);
    assert!(rig.read("log").ends_with("stopped\n"));
}

#[test]
fn a_pairing_context_did_not_end_is_given_back_later() {
    let rig = Rig::new((500, "{}"));
    let kept = "ws://".to_owned() + rig.endpoint.strip_prefix("http://").unwrap();
    rig.keychain.write(&format!("{kept}\nm-1\n{GRANT}"));
    rig.service.store(true, SeqCst);
    let host = rig.open_with(STAY, soon);
    host.resume();
    until("asked again", || rig.asked().len() >= 3);
    assert!(rig.asked().iter().all(|a| a == "leave"));
    assert_eq!((rig.runs(), rig.keychain.read().is_some()), (0, true));
    host.set_enabled(false);
}

#[test]
fn on_battery_it_may_sleep() {
    let rig = Rig::registering();
    rig.computer.on_mains.store(false, SeqCst);
    let host = rig.open(&format!(
        "{ONLINE}\nsleep 0.1\necho '{{\"state\":\"online\",\"busy\":2}}'\n{STAY}"
    ));
    host.set_enabled(true);
    until("online", || host.status().state == RunState::Online);
    assert!(!host.status().awake);
    rig.computer.on_mains.store(true, SeqCst);
    until("plugged in", || host.status().awake);
    drop(host);
    until("let go of", || rig.computer.holds.load(SeqCst) == 0);
}

#[test]
fn a_build_without_the_runner_says_so() {
    let rig = Rig::registering();
    let host = rig.open_program(None, soon);
    assert!(!host.status().available);
    assert_eq!(host.set_enabled(true).state, RunState::Unavailable);
    let host = rig.open_program(Some("/nowhere/context-machine".into()), soon);
    host.set_enabled(true);
    until("failed", || host.status().state == RunState::Failed);
}

#[test]
fn a_grant_left_by_a_force_quit_is_cleared_away() {
    let rig = Rig::registering();
    fs::create_dir_all(rig.data().join("grant-left")).unwrap();
    fs::write(rig.data().join("grant-left/grant"), GRANT).unwrap();
    let _host = rig.open(STAY);
    assert_eq!(rig.grant_folders(), 0);
}

#[test]
fn waits_double_up_to_five_minutes() {
    assert_eq!(
        [0, 1, 2, 50].map(|n| restart_after(n).as_secs()),
        [2, 4, 8, 300]
    );
}

/// This test runs itself again as the app, so that the app can be killed.
#[test]
fn a_force_quit_app_closes_the_runners_pipe() {
    const APP: &str = "CONTEXT_TEST_IS_THE_APP";
    if let Some(said) = std::env::var_os(APP) {
        let rig = Rig::registering();
        let host = rig.open(&format!("{ONLINE}\ncat > /dev/null\necho >> $T/ended"));
        host.set_enabled(true);
        until("online", || host.status().state == RunState::Online);
        fs::write(said, rig.dir.path().to_str().unwrap()).unwrap();
        std::thread::sleep(Duration::from_secs(60));
        return;
    }
    let dir = tempdir().unwrap();
    let said = dir.path().join("said");
    let mut app = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "a_force_quit_app_closes_the_runners_pipe"])
        .env(APP, &said)
        .env("TMPDIR", dir.path())
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();
    let folder = || fs::read_to_string(&said).ok().filter(|s| !s.is_empty());
    until("the app has a runner", || folder().is_some());
    let ended = PathBuf::from(folder().unwrap()).join("ended");
    std::thread::sleep(Duration::from_millis(200));
    assert!(!ended.exists(), "the pipe is open while the app runs");
    app.kill().unwrap(); // SIGKILL
    app.wait().unwrap();
    until("the runner hears it", || ended.exists());
}
