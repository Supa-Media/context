//! Keeping this computer awake for the workspaces it keeps, when its owner asked for that.
//!
//! Asleep, a computer can't answer the owner's phone, their AI apps or the people a workspace is shared with. Only
//! while it is plugged in and keeps one: a laptop on battery sleeps as it always has. A closed lid still sleeps.
use crate::{device, shell::Shell};
use context_machine_host::{Computer, Hold, ThisComputer};
use serde_json::{json, Value};
use std::{
    sync::{
        mpsc::{channel, Receiver, Sender},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::Manager;

/// How often the plug and the list of workspaces are looked at when nothing said they changed.
const LOOK: Duration = Duration::from_secs(60);

/// Wakes the thread that decides. Dropped with the app, which ends the thread and lets the computer sleep.
struct Awake(Mutex<Sender<()>>);

pub fn install(shell: &Shell) {
    let (tell, heard) = channel();
    let (settings, app) = (shell.settings.clone(), shell.app.clone());
    let wanted = move || settings.get().stay_awake && device::hosts_any(&app);
    std::thread::spawn(move || keep(&ThisComputer, wanted, &heard, LOOK));
    shell.app.manage(Awake(Mutex::new(tell)));
}

/// The account, the workspaces kept here or the switch changed.
pub fn changed(shell: &Shell) {
    if let Some(awake) = shell.app.try_state::<Awake>() {
        let _ = awake.0.lock().map(|tell| tell.send(()));
    }
}

fn keep(computer: &impl Computer, wanted: impl Fn() -> bool, heard: &Receiver<()>, look: Duration) {
    let mut held: Option<Box<dyn Hold>> = None;
    loop {
        if !(wanted() && computer.on_mains()) {
            held = None;
        } else if !held.as_mut().is_some_and(|hold| hold.holds()) {
            held = computer.hold_awake();
        }
        if let Err(std::sync::mpsc::RecvTimeoutError::Disconnected) = heard.recv_timeout(look) {
            return;
        }
    }
}

/// The page's switch: `{on}` sets it, anything else only asks. `None` for a payload that is neither.
pub fn asked(shell: &Arc<Shell>, payload: &Value) -> Option<Value> {
    match &payload["on"] {
        Value::Null => {}
        Value::Bool(on) => {
            // Held in memory even when the disk refuses it, so the switch does what it shows until the app quits.
            let _ = shell.settings.update(|settings| settings.stay_awake = *on);
            changed(shell);
        }
        _ => return None,
    }
    Some(json!({"on": shell.settings.get().stay_awake}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};

    #[derive(Default)]
    struct Fake {
        mains: AtomicBool,
        holds: Arc<AtomicUsize>,
        taken: AtomicUsize,
        ended: Arc<AtomicBool>,
    }
    struct Held {
        holds: Arc<AtomicUsize>,
        ended: Arc<AtomicBool>,
    }
    impl Hold for Held {
        fn holds(&mut self) -> bool {
            !self.ended.swap(false, SeqCst)
        }
    }
    impl Drop for Held {
        fn drop(&mut self) {
            self.holds.fetch_sub(1, SeqCst);
        }
    }
    struct Handle(Arc<Fake>);
    impl Computer for Handle {
        fn name(&self) -> String {
            String::new()
        }
        fn on_mains(&self) -> bool {
            self.0.mains.load(SeqCst)
        }
        fn hold_awake(&self) -> Option<Box<dyn Hold>> {
            self.0.holds.fetch_add(1, SeqCst);
            self.0.taken.fetch_add(1, SeqCst);
            Some(Box::new(Held {
                holds: self.0.holds.clone(),
                ended: self.0.ended.clone(),
            }))
        }
    }

    #[test]
    fn held_once_only_while_wanted_and_plugged_in_and_let_go_at_the_end() {
        let fake = Arc::new(Fake::default());
        let wanted = Arc::new(AtomicBool::new(false));
        let (tell, heard) = channel();
        let (computer, want) = (Handle(fake.clone()), wanted.clone());
        let thread = std::thread::spawn(move || {
            keep(
                &computer,
                move || want.load(SeqCst),
                &heard,
                Duration::from_secs(600),
            )
        });
        let settles = |mains: bool, want: bool, holds: usize| {
            fake.mains.store(mains, SeqCst);
            wanted.store(want, SeqCst);
            // Twice: the second look must not hold it again.
            for _ in 0..2 {
                tell.send(()).unwrap();
                let end = std::time::Instant::now() + Duration::from_secs(5);
                while fake.holds.load(SeqCst) != holds {
                    assert!(std::time::Instant::now() < end, "{mains} {want} {holds}");
                    std::thread::sleep(Duration::from_millis(2));
                }
            }
        };
        settles(true, false, 0);
        settles(true, true, 1);
        settles(false, true, 0);
        settles(true, true, 1);
        // The program that held it ended by itself: the next look holds it again.
        assert_eq!(fake.taken.load(SeqCst), 2);
        fake.ended.store(true, SeqCst);
        tell.send(()).unwrap();
        let end = std::time::Instant::now() + Duration::from_secs(5);
        while fake.taken.load(SeqCst) != 3 {
            assert!(std::time::Instant::now() < end, "held again");
            std::thread::sleep(Duration::from_millis(2));
        }
        drop(tell);
        thread.join().unwrap();
        assert_eq!(fake.holds.load(SeqCst), 0);
    }
}
