//! The `when` rule (docs/decisions/app-and-console/computers.md): `never`
//! stops everything; `away` holds back bots and other people's work while the
//! computer is in use or on battery; the owner's own ask is stopped only by
//! `never`; and `local.json` can make it stricter, never looser.

use super::*;
use crate::protocol::{AssignKind, When};

/// Who sent the work.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Who {
    OwnerAsk,
    Other,
    OwnersBot,
    OthersBot,
}

const EVERYONE: [Who; 4] = [Who::OwnerAsk, Who::Other, Who::OwnersBot, Who::OthersBot];

const IDLE: Presence = Presence {
    idle: Idle::Seconds(301),
    on_battery: false,
};
const IN_USE: Presence = Presence {
    idle: Idle::Seconds(12),
    on_battery: false,
};
const NO_SCREEN: Presence = Presence {
    idle: Idle::NoScreen,
    on_battery: false,
};
const ON_BATTERY_IDLE: Presence = Presence {
    idle: Idle::Seconds(3600),
    on_battery: true,
};
const ON_BATTERY_NO_SCREEN: Presence = Presence {
    idle: Idle::NoScreen,
    on_battery: true,
};
const EVERYWHERE: [Presence; 6] = [
    IDLE,
    IN_USE,
    NO_SCREEN,
    ON_BATTERY_IDLE,
    ON_BATTERY_NO_SCREEN,
    Presence::UNREAD,
];

struct World {
    f: Fixture,
    work: PathBuf,
    ledger: Ledger,
}

fn world() -> World {
    let f = fixture();
    let work = f.outside.join("work");
    fs::create_dir_all(&work).unwrap();
    World {
        f,
        work,
        ledger: Ledger::default(),
    }
}

impl World {
    fn rules(&self, when: Option<When>) -> Rules {
        Rules {
            when,
            ..rules(&self.f)
        }
    }

    fn work(&self, who: Who) -> Assign {
        let mut a = assign(
            &self.f.allowed,
            matches!(who, Who::OwnerAsk | Who::OwnersBot),
        );
        if matches!(who, Who::OwnersBot | Who::OthersBot) {
            a.kind = Some(AssignKind::Bot);
            a.folder = WORK_FOLDER.into();
        }
        a
    }

    fn check(&self, rules: &Rules, who: Who, presence: Presence) -> Option<RefusalCode> {
        let snapshot = Snapshot {
            work: Some(&self.work),
            presence,
            ..snap(&self.ledger, 0)
        };
        code(check(rules, &self.work(who), &snapshot))
    }
}

#[test]
fn never_refuses_everything_the_owners_own_ask_included() {
    let w = world();
    let r = w.rules(Some(When::Never));
    for who in EVERYONE {
        for presence in EVERYWHERE {
            assert_eq!(
                w.check(&r, who, presence),
                Some(RefusalCode::Rule),
                "{who:?} {presence:?}"
            );
        }
    }
}

#[test]
fn always_and_absent_hold_nothing_back() {
    let w = world();
    for when in [None, Some(When::Always)] {
        let r = w.rules(when);
        for who in EVERYONE {
            for presence in EVERYWHERE {
                assert_eq!(
                    w.check(&r, who, presence),
                    None,
                    "{when:?} {who:?} {presence:?}"
                );
            }
        }
    }
}

// Threat: "work starts on a laptop its owner is typing on".
#[test]
fn away_refuses_bots_and_others_while_the_computer_is_in_use() {
    let w = world();
    let r = w.rules(Some(When::Away));
    for who in [Who::Other, Who::OwnersBot, Who::OthersBot] {
        assert_eq!(
            w.check(&r, who, IN_USE),
            Some(RefusalCode::InUse),
            "{who:?}"
        );
        // A screen session nobody could read is in use, never away.
        assert_eq!(
            w.check(&r, who, Presence::UNREAD),
            Some(RefusalCode::InUse),
            "{who:?}"
        );
    }
}

#[test]
fn away_lets_them_in_after_five_minutes_without_input() {
    let w = world();
    let r = w.rules(Some(When::Away));
    for who in [Who::Other, Who::OwnersBot, Who::OthersBot] {
        assert_eq!(w.check(&r, who, IDLE), None, "{who:?}");
        let just_under = Presence {
            idle: Idle::Seconds(299),
            on_battery: false,
        };
        assert_eq!(w.check(&r, who, just_under), Some(RefusalCode::InUse));
        let just = Presence {
            idle: Idle::Seconds(300),
            on_battery: false,
        };
        assert_eq!(w.check(&r, who, just), None);
    }
}

#[test]
fn a_computer_with_no_screen_is_always_away() {
    let w = world();
    let r = w.rules(Some(When::Away));
    for who in EVERYONE {
        assert_eq!(w.check(&r, who, NO_SCREEN), None, "{who:?}");
    }
}

#[test]
fn away_starts_nothing_new_on_battery_however_idle() {
    let w = world();
    let r = w.rules(Some(When::Away));
    for who in [Who::Other, Who::OwnersBot, Who::OthersBot] {
        for presence in [ON_BATTERY_IDLE, ON_BATTERY_NO_SCREEN] {
            assert_eq!(
                w.check(&r, who, presence),
                Some(RefusalCode::InUse),
                "{who:?} {presence:?}"
            );
        }
    }
}

#[test]
fn the_owners_own_ask_is_never_held_by_away() {
    let w = world();
    let r = w.rules(Some(When::Away));
    for presence in EVERYWHERE {
        assert_eq!(w.check(&r, Who::OwnerAsk, presence), None, "{presence:?}");
    }
}

/// `fromOwner` alone does not make a bot's run the owner's own ask.
#[test]
fn a_bot_is_governed_even_when_it_is_the_owners() {
    let w = world();
    assert!(governed_by_when(&w.work(Who::OwnersBot)));
    assert!(governed_by_when(&w.work(Who::OthersBot)));
    assert!(governed_by_when(&w.work(Who::Other)));
    assert!(!governed_by_when(&w.work(Who::OwnerAsk)));
    // `kind: "job"` said out loud is the same as leaving it out.
    let mut job = w.work(Who::OwnerAsk);
    job.kind = Some(AssignKind::Job);
    assert!(!governed_by_when(&job));
}

fn local(when: When) -> LocalLimits {
    LocalLimits {
        when: Some(when),
        ..Default::default()
    }
}

#[test]
fn local_json_narrows_when() {
    let w = world();
    // The gateway says always; the owner's own file says away.
    let e = effective(&w.rules(Some(When::Always)), &local(When::Away), 4);
    assert_eq!(e.when(), When::Away);
    assert_eq!(w.check(&e, Who::Other, IN_USE), Some(RefusalCode::InUse));
    assert_eq!(w.check(&e, Who::OwnerAsk, IN_USE), None);
    // An older gateway that sends no `when` at all is narrowed the same.
    let e = effective(&w.rules(None), &local(When::Away), 4);
    assert_eq!(
        w.check(&e, Who::OthersBot, IN_USE),
        Some(RefusalCode::InUse)
    );
    let e = effective(&w.rules(None), &local(When::Never), 4);
    assert_eq!(w.check(&e, Who::OwnerAsk, IDLE), Some(RefusalCode::Rule));
    let e = effective(&w.rules(Some(When::Away)), &local(When::Never), 4);
    assert_eq!(e.when(), When::Never);
}

// Threat: "a file on the machine, or the gateway, widens what the other narrowed".
#[test]
fn local_json_never_widens_when() {
    let w = world();
    for (gateway, mine, held) in [
        (When::Never, When::Always, When::Never),
        (When::Never, When::Away, When::Never),
        (When::Away, When::Always, When::Away),
        (When::Away, When::Away, When::Away),
        (When::Always, When::Always, When::Always),
    ] {
        let e = effective(&w.rules(Some(gateway)), &local(mine), 4);
        assert_eq!(e.when(), held, "{gateway:?} {mine:?}");
    }
    // No local word leaves the gateway's as it came.
    for gateway in [
        None,
        Some(When::Never),
        Some(When::Away),
        Some(When::Always),
    ] {
        let e = effective(&w.rules(gateway), &LocalLimits::default(), 4);
        assert_eq!(e.when, gateway);
    }
}

#[test]
fn local_json_reads_when() {
    let l: LocalLimits = serde_json::from_str(r#"{ "when": "away" }"#).unwrap();
    assert_eq!(l.when, Some(When::Away));
    assert_eq!(LocalLimits::default().when, None);
}

// Threat: "a bot someone else owns reaches the owner's own folders or screen".
#[test]
fn a_bot_runs_only_in_the_work_folder_and_never_with_computer_use() {
    let w = world();
    let r = w.rules(None);
    let snapshot = Snapshot {
        work: Some(&w.work),
        ..snap(&w.ledger, 0)
    };
    for who in [Who::OwnersBot, Who::OthersBot] {
        let mut a = w.work(who);
        assert_eq!(
            check(&r, &a, &snapshot).unwrap(),
            fs::canonicalize(&w.work).unwrap()
        );
        // An allowed folder a job could use is still not a bot's.
        a.folder = s(&w.f.allowed);
        assert_eq!(code(check(&r, &a, &snapshot)), Some(RefusalCode::Folder));
        let mut a = w.work(who);
        a.computer_use = true;
        assert_eq!(
            code(check(&r, &a, &snapshot)),
            Some(RefusalCode::Rule),
            "{who:?}"
        );
    }
}

/// The other limits still hold once `when` lets work in.
#[test]
fn away_does_not_skip_the_other_checks() {
    let w = world();
    let r = Rules {
        tools: vec![Tool::Codex],
        ..w.rules(Some(When::Away))
    };
    assert_eq!(w.check(&r, Who::Other, IDLE), Some(RefusalCode::Tool));
}
