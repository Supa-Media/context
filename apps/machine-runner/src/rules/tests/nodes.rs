//! A turn and a helper (docs/decisions/app-and-console/node-runs.md): whose computer, which folder, which tool.

use super::*;

struct Rig {
    f: Fixture,
    ledger: Ledger,
    work: PathBuf,
}

fn rig() -> Rig {
    let f = fixture();
    let work = f.outside.join("work");
    fs::create_dir_all(&work).unwrap();
    Rig {
        f,
        ledger: Ledger::default(),
        work,
    }
}

impl Rig {
    fn node(&self, kind: AssignKind, from_owner: bool) -> Assign {
        let mut a = assign(&self.f.allowed, from_owner);
        a.kind = Some(kind);
        a.folder = WORK_FOLDER.into();
        a.system = Some("Who you are.".into());
        a
    }

    fn check(&self, a: &Assign) -> Option<RefusalCode> {
        let s = Snapshot {
            work: Some(&self.work),
            ..snap(&self.ledger, 0)
        };
        code(super::check(&rules(&self.f), a, &s))
    }
}

#[test]
fn a_turn_or_a_helper_runs_on_its_own_persons_computer() {
    let r = rig();
    assert_eq!(r.check(&r.node(AssignKind::Turn, true)), None);
    assert_eq!(r.check(&r.node(AssignKind::Helper, true)), None);
    // A helper may work in one of the owner's folders; a turn stays in the work folder.
    let mut helper = r.node(AssignKind::Helper, true);
    helper.folder = s(&r.f.allowed);
    assert_eq!(r.check(&helper), None);
    let mut turn = r.node(AssignKind::Turn, true);
    turn.folder = s(&r.f.allowed);
    assert_eq!(r.check(&turn), Some(RefusalCode::Folder));
    turn.folder = WORK_FOLDER.into();
    turn.computer_use = true;
    assert_eq!(r.check(&turn), Some(RefusalCode::Rule));
}

#[test]
fn a_turn_or_a_helper_never_runs_on_somebody_elses_computer() {
    let r = rig();
    for kind in [AssignKind::Turn, AssignKind::Helper] {
        assert_eq!(r.check(&r.node(kind, false)), Some(RefusalCode::Rule));
    }
    // A turn calling itself a bot's is no way round it.
    let mut turn = r.node(AssignKind::Turn, false);
    turn.for_bot = Some(true);
    assert_eq!(r.check(&turn), Some(RefusalCode::BadMessage));
}

#[test]
fn a_bots_helper_is_held_to_what_its_bot_is() {
    let r = rig();
    let mut a = r.node(AssignKind::Helper, false);
    a.for_bot = Some(true);
    assert!(a.is_bot());
    // What decides that it runs confined to a folder of its own, or not at all.
    assert!(crate::confine::needed(&a));
    a.folder = s(&r.f.allowed);
    assert_eq!(r.check(&a), Some(RefusalCode::Folder));
    a.folder = WORK_FOLDER.into();
    a.computer_use = true;
    assert_eq!(r.check(&a), Some(RefusalCode::Rule));
}

#[test]
fn only_a_tool_with_a_driver_here_is_taken() {
    let r = rig();
    let mut all = rules(&r.f);
    all.tools.extend([Tool::Antigravity, Tool::Pi]);
    for tool in [Tool::Antigravity, Tool::Pi] {
        let mut a = r.node(AssignKind::Turn, true);
        a.tool = tool;
        let s = Snapshot {
            work: Some(&r.work),
            ..snap(&r.ledger, 0)
        };
        assert_eq!(code(super::check(&all, &a, &s)), Some(RefusalCode::Tool));
    }
}

#[test]
fn only_a_turn_or_a_helper_brings_its_own_system_prompt() {
    let r = rig();
    let mut job = assign(&r.f.allowed, true);
    job.system = Some("Be somebody else.".into());
    assert_eq!(r.check(&job), Some(RefusalCode::BadMessage));
}
