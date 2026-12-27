//! The check every assignment passes on the machine before anything starts.
//!
//! The gateway checks too, so a slot is not taken in the first place. This is
//! the second check: neither a gateway bug nor a compromised gateway gets a job
//! past the folders, the tools or the limits the owner set, because the runner
//! refuses it here. The rules arrive in `welcome` and `rules` and are kept in
//! `rules.json`; `local.json`, which only the owner edits on the machine, can
//! narrow them further and nothing the gateway sends widens it.

use crate::idle::{self, Presence};
use crate::limits::Ledger;
use crate::protocol::{Assign, AssignKind, RefusalCode, Rules, Tool, When};
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};

pub const LONGEST_RUN_CEILING_MS: u64 = 24 * 60 * 60 * 1000;

/// The folder an assignment names when the owner chose none: the runner's own
/// work folder in its app data (`work_dir`), made the first time a job needs it
/// (owner, 2026-11-05: "isn't there some app data folder that we could just run
/// out of"). The gateway sends it only while the machine has no folder of the
/// owner's; it is never a path, so it can never name somewhere else.
pub const WORK_FOLDER: &str = "@work";
pub const MAX_SLOTS: u32 = 8;
/// What a computer's day and week are until its owner says otherwise (`DEFAULT_LIMITS` in `machineProtocol.cjs`).
const USUAL_DAY_MS: u64 = 4 * 60 * 60 * 1000;
const USUAL_WEEK_MS: u64 = 20 * 60 * 60 * 1000;

/// Narrowing the owner keeps on the machine itself. Every field is optional;
/// what is set only takes away.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LocalLimits {
    pub folders: Option<Vec<String>>,
    pub tools: Option<Vec<Tool>>,
    pub max_slots: Option<u32>,
    pub day_ms: Option<u64>,
    /// Take no one else's asks on this machine.
    pub owner_only: bool,
    /// Shell programs an `edits` run may start (git, pnpm, cargo, ...).
    /// Absent means the built-in list.
    pub allowed_commands: Option<Vec<String>>,
    /// When bots and other people's work may start here: `never`, `away` or
    /// `always`. The stricter of this and Context's setting holds.
    pub when: Option<When>,
}

impl LocalLimits {
    /// What a `local.json` that can't be read means: no folder, no tool, no program, no other person's run, and never.
    /// An empty program list, not an unset one: unset means the built-in list, the widest one.
    pub fn closed() -> Self {
        LocalLimits {
            folders: Some(vec![]),
            tools: Some(vec![]),
            allowed_commands: Some(vec![]),
            owner_only: true,
            when: Some(When::Never),
            ..Default::default()
        }
    }
}

/// Programs an `edits` run may start without asking, when `local.json` names
/// none: version control and the usual build and test tools.
pub const DEFAULT_COMMANDS: &[&str] = &[
    "git",
    "gh",
    "ls",
    "cat",
    "head",
    "tail",
    "grep",
    "rg",
    "find",
    "wc",
    "diff",
    "mkdir",
    "node",
    "npm",
    "npx",
    "pnpm",
    "yarn",
    "bun",
    "deno",
    "tsc",
    "python",
    "python3",
    "pip",
    "pytest",
    "uv",
    "cargo",
    "rustc",
    "go",
    "make",
    "swift",
    "xcodebuild",
];

/// The rules after the owner's local narrowing and the hard ceilings.
pub fn effective(rules: &Rules, local: &LocalLimits, most: u32) -> Rules {
    let mut r = rules.clone();
    if let Some(allowed) = &local.folders {
        r.folders
            .retain(|f| allowed.iter().any(|a| Path::new(f).starts_with(a)));
    }
    if let Some(allowed) = &local.tools {
        r.tools.retain(|t| allowed.contains(t));
    }
    let l = &mut r.limits;
    l.slots = l.slots.clamp(1, most.clamp(1, MAX_SLOTS));
    if let Some(max) = local.max_slots {
        l.slots = l.slots.min(max.max(1));
    }
    if let Some(d) = local.day_ms {
        l.day_ms = l.day_ms.min(d);
    }
    if local.owner_only {
        l.others_runs_per_day = 0;
        l.others_day_ms = 0;
    }
    l.others_day_ms = l.others_day_ms.min(l.day_ms);
    l.longest_run_ms = l.longest_run_ms.clamp(60_000, LONGEST_RUN_CEILING_MS);
    // never < away < always: the owner's local word can only move it down.
    if let Some(local_when) = local.when {
        r.when = Some(rules.when().min(local_when));
    }
    r
}

#[cfg(test)]
mod narrowing_tests {
    use super::*;

    /// Applying the owner's narrowing again to rules already narrowed keeps the narrower answer: a file that turns
    /// unreadable mid-session closes the machine at the next assignment.
    #[test]
    fn narrowing_again_only_narrows() {
        let open_rules = Rules {
            folders: vec!["/home/x/a".into()],
            tools: vec![Tool::Claude],
            ..Default::default()
        };
        let first = effective(&open_rules, &LocalLimits::default(), 4);
        assert_eq!(first.folders.len(), 1);
        let closed_again = effective(&first, &LocalLimits::closed(), 4);
        assert!(closed_again.folders.is_empty());
        assert!(closed_again.tools.is_empty());
        assert_eq!(closed_again.when(), When::Never);
    }
}

/// The merged rules, narrowed again by the owner's `local.json` as it is now: a file that turned unreadable since the
/// rules were merged closes the machine at the next assignment. This only ever narrows, so a file that is later fixed
/// keeps the narrowing until the next rules or a restart.
pub fn narrowed_again(rules: &Rules, local: &LocalLimits, most: u32) -> Rules {
    effective(rules, local, most)
}

pub fn allowed_commands(local: &LocalLimits) -> Vec<String> {
    match &local.allowed_commands {
        Some(list) => list
            .iter()
            .filter(|c| is_program_name(c))
            .cloned()
            .collect(),
        None => DEFAULT_COMMANDS.iter().map(|s| s.to_string()).collect(),
    }
}

/// A program name for `Bash(<name>:*)`: no spaces, no shell, no path tricks.
pub fn is_program_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-+".contains(c))
}

/// Where the machine stands when an assignment arrives.
pub struct Snapshot<'a> {
    pub now_ms: u64,
    pub running: u32,
    pub running_runs: &'a [String],
    pub available_mb: u64,
    pub claude_ready: bool,
    pub codex_ready: bool,
    pub ledger: &'a Ledger,
    pub utc_offset_minutes: i32,
    /// The work folder, made and allowed (`ready_work_dir`), or None when it
    /// could not be made or `local.json` narrows it out.
    pub work: Option<&'a Path>,
    /// Whether anyone is at the computer and whether it is on battery, read
    /// when the assignment arrived (`idle.rs`). Only `when: away` looks at it.
    pub presence: Presence,
    /// On a server that runs everything in boxes (`boxes.rs`), whether one more of this run's size fits. It is held by
    /// that and not by slots.
    pub box_fits: Option<bool>,
}

/// A refusal, with when it stops holding where the runner knows.
#[derive(Debug, PartialEq, Eq)]
pub struct Refused {
    pub code: RefusalCode,
    pub until: Option<u64>,
}

fn no(code: RefusalCode) -> Refused {
    Refused { code, until: None }
}

/// Work the `when` rule holds back: everything but the owner's own ask to Tex.
/// A bot's run is held even when the bot is the owner's own, because nobody
/// asked for it just now.
pub fn governed_by_when(a: &Assign) -> bool {
    a.is_bot() || !a.from_owner
}

/// Every reason a run must not start here, checked in order; the first wins.
/// Returns the allowed folder the run's folder resolves to.
pub fn check(rules: &Rules, a: &Assign, s: &Snapshot) -> Result<PathBuf, Refused> {
    use RefusalCode::*;
    if !crate::protocol::valid_id(&a.run_id)
        || !crate::protocol::valid_id(&a.job_id)
        || a.grant.token.is_empty()
        || !endpoint_ok(&a.grant.mcp_url)
        || s.running_runs.iter().any(|r| r == &a.run_id)
        || (!a.is_node() && a.system.is_some())
        || (a.for_bot.is_some() && a.kind != Some(AssignKind::Helper))
    {
        return Err(no(BadMessage));
    }
    // A turn answers its person's own chat with their private notes in reach, and a helper with no bot behind it is their
    // own work: neither ever runs on a computer somebody else owns, whatever the gateway sent.
    if a.is_node() && !a.is_bot() && !a.from_owner {
        return Err(no(Rule));
    }
    // `when` (docs/decisions/app-and-console/computers.md). `never` stops
    // everything. `away` holds back what the owner did not ask for themselves,
    // a bot's run and anyone else's job, while the computer is in use or on
    // battery; the owner's own ask to Tex is never held by it. Only new work is
    // checked here: nothing stops a run that has started.
    match rules.when() {
        When::Never => return Err(no(Rule)),
        When::Away if governed_by_when(a) && !idle::standing(&s.presence).away() => {
            return Err(no(InUse));
        }
        _ => {}
    }
    if !matches!(
        a.tool,
        crate::protocol::Tool::Claude | crate::protocol::Tool::Codex
    ) || !rules.tools.contains(&a.tool)
    {
        return Err(no(Tool));
    }
    // Somebody else's bot is held to a folder of its own (`confine.rs`), which only Claude Code can be.
    if crate::confine::needed(a) && a.tool != crate::protocol::Tool::Claude {
        return Err(no(Tool));
    }
    let ready = match a.tool {
        crate::protocol::Tool::Claude => s.claude_ready,
        crate::protocol::Tool::Codex => s.codex_ready,
        crate::protocol::Tool::Antigravity | crate::protocol::Tool::Pi => false,
    };
    if !ready {
        return Err(no(NotReady));
    }
    // A bot runs in the runner's own work folder and nowhere else: lending a
    // computer to a bot never lends the owner's own folders with it.
    // A turn is a chat, not work in a checkout, so it stays there too.
    if (a.is_bot() || a.kind == Some(AssignKind::Turn)) && a.folder != WORK_FOLDER {
        return Err(no(Folder));
    }
    let root = if a.folder == WORK_FOLDER {
        s.work
            .and_then(|w| std::fs::canonicalize(w).ok())
            .filter(|w| !is_too_broad(w))
            .ok_or(no(Folder))?
    } else {
        let folders: Vec<PathBuf> = rules.folders.iter().map(PathBuf::from).collect();
        allowed_root(&folders, Path::new(&a.folder)).ok_or(no(Folder))?
    };
    // Computer use is the owner's own ask only, and never a bot's run.
    if a.computer_use
        && (a.is_bot() || a.kind == Some(AssignKind::Turn) || !a.from_owner || !rules.computer_use)
    {
        return Err(no(Rule));
    }
    let l = &rules.limits;
    if !s.box_fits.unwrap_or(s.running < l.slots) {
        return Err(no(Busy));
    }
    if !a.from_owner && l.keep_one_for_owner == Some(true) && s.running + 1 >= l.slots {
        return Err(no(Busy));
    }
    if s.available_mb < crate::slots::MIN_FREE_MB {
        return Err(no(Memory));
    }
    if l.pause_near_plan_limit {
        if let Some(until) = s.ledger.paused_until_ms(a.tool).filter(|u| *u > s.now_ms) {
            return Err(Refused {
                code: PlanLimit,
                until: Some(until),
            });
        }
    }
    let day = s.ledger.day_of(s.now_ms, s.utc_offset_minutes);
    let tomorrow = Some(s.ledger.day_start_ms(day + 1, s.utc_offset_minutes));
    let today = s.ledger.day(day);
    // Many runs at once use up the usual day in minutes, so a server counts only a limit its owner chose.
    let counted = |ms: u64, usual: u64| s.box_fits.is_none() || ms != usual;
    if counted(l.day_ms, USUAL_DAY_MS) && today.total_ms() >= l.day_ms {
        return Err(Refused {
            code: LimitDay,
            until: tomorrow,
        });
    }
    if counted(l.week_ms, USUAL_WEEK_MS) && s.ledger.week_ms(day) >= l.week_ms {
        return Err(no(LimitWeek));
    }
    if let Some(cap) = l.week_tokens {
        if s.ledger.week_tokens(day) >= cap {
            return Err(no(LimitWeek));
        }
    }
    if !a.from_owner
        && (today.others_ms >= l.others_day_ms || today.others_runs >= l.others_runs_per_day)
    {
        return Err(Refused {
            code: LimitOthers,
            until: tomorrow,
        });
    }
    if a.deadline <= s.now_ms || a.deadline - s.now_ms > l.longest_run_ms {
        return Err(no(Rule));
    }
    Ok(root)
}

/// The run grant goes only to an https endpoint, or to this machine itself for
/// a self-hosted gateway under test.
pub fn endpoint_ok(url: &str) -> bool {
    if let Some(rest) = url.strip_prefix("https://") {
        return !rest.is_empty();
    }
    ["http://127.0.0.1:", "http://localhost:"]
        .iter()
        .any(|p| url.starts_with(p))
}

/// The allowed folder that holds `folder`, compared after resolving symlinks
/// and `..`, so neither a link nor a dotted path walks out of the wall. A
/// folder that does not exist is refused: there is nothing to resolve.
pub fn allowed_root(allowed: &[PathBuf], folder: &Path) -> Option<PathBuf> {
    if !folder.is_absolute() {
        return None;
    }
    let real = std::fs::canonicalize(folder).ok()?;
    allowed.iter().find_map(|root| {
        let root_real = std::fs::canonicalize(root).ok()?;
        if is_too_broad(&root_real) {
            return None;
        }
        real.starts_with(&root_real).then_some(root_real)
    })
}

/// A folder that would put the whole machine or the person's whole home in
/// reach is never an allowed folder, whatever the settings say.
pub fn is_too_broad(p: &Path) -> bool {
    if p.components()
        .filter(|c| matches!(c, Component::Normal(_)))
        .count()
        == 0
    {
        return true;
    }
    if let Some(home) = home_dir().and_then(|h| std::fs::canonicalize(h).ok()) {
        if home.starts_with(p) {
            return true;
        }
    }
    false
}

/// The runner's own work folder: `CONTEXT_MACHINE_WORK` when set, else
/// `~/Library/Application Support/context-machine/work` on a Mac and
/// `$XDG_DATA_HOME` (or `~/.local/share`) `/context-machine/work` elsewhere,
/// beside the coding tools the app installs and apart from the runner's keys.
pub fn work_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("CONTEXT_MACHINE_WORK").filter(|d| !d.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    let home = home_dir()?;
    let data = if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|d| d.is_absolute())
            .unwrap_or_else(|| home.join(".local/share"))
    };
    Some(data.join("context-machine").join("work"))
}

/// The work folder, made if it is missing, when `local.json` lets it in: a
/// folder list there only takes away, so the work folder must sit under one.
pub fn ready_work_dir(local: &LocalLimits) -> Option<PathBuf> {
    let dir = work_dir().filter(|d| d.is_absolute())?;
    if let Some(allowed) = &local.folders {
        if !allowed.iter().any(|a| dir.starts_with(a)) {
            return None;
        }
    }
    crate::state::make_private_dir(&dir).ok()?;
    Some(dir)
}

pub fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .filter(|h| !h.is_empty())
        .map(PathBuf::from)
}

#[cfg(test)]
mod tests;
