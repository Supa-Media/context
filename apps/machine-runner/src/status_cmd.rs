//! `context-machine status`: what this computer is doing and what its rules say.

use anyhow::Result;

use crate::state::State;
use crate::{facts, idle, limits, machine, protocol, rules, service, slots};

pub(crate) async fn status(state: &State, home: &std::path::Path, json: bool) -> Result<()> {
    let facts = facts::gather().await;
    let advice = slots::advise(facts.memory_mb, facts.cores);
    let rules = rules::effective(&state.rules(), &state.local(), advice.most);
    let offset = limits::utc_offset_minutes(rules.limits.time_zone.as_deref());
    let ledger = state.ledger();
    let day = ledger.day_of(machine::now_ms(), offset);
    let m = state.machine();
    // The system service's grant is out of this account's reach; what it paired as is not a secret.
    let system = service::system_installed();
    let paired = state.grant(None).is_ok() || (system && !m.machine_id.is_empty());
    let today = ledger.day(day).total_ms() / 60_000;
    let week = ledger.week_ms(day) / 60_000;
    let (day_limit, week_limit) = (rules.limits.day_ms / 60_000, rules.limits.week_ms / 60_000);
    let when = rules.when();
    // Read only under `away`: nothing else looks at it.
    let standing = if when == protocol::When::Away {
        Some(idle::standing(&idle::presence().await))
    } else {
        None
    };
    let service = if service::system_installed() {
        Some("system")
    } else if service::is_installed(home) {
        Some("user")
    } else {
        None
    };
    if json {
        println!(
            "{}",
            serde_json::json!({
                "paired": paired, "machineId": m.machine_id, "name": m.name, "endpoint": m.endpoint, "service": service::is_installed(home),
                "facts": facts, "slots": rules.limits.slots, "recommended": advice.recommended, "most": advice.most,
                "usedTodayMinutes": today, "dayMinutes": day_limit, "usedWeekMinutes": week, "weekMinutes": week_limit,
                "folders": rules.folders, "serviceKind": service,
                "when": when.name(), "away": standing.map(|s| s.away()), "awayWhy": standing.map(|s| s.word()),
            })
        );
        return Ok(());
    }
    println!(
        "{}",
        if paired {
            format!("Paired as {} with {}", m.name, m.endpoint)
        } else {
            "Not paired. Run `context-machine pair`.".into()
        }
    );
    println!(
        "Service: {}",
        match service {
            Some("system") => "installed (starts with this computer)",
            Some(_) => "installed",
            None => "not installed",
        }
    );
    if !system {
        println!("Bots: off. They need the system service, which keeps this computer's key in an account of its own:\n  {}", crate::guard::INSTALL_COMMAND);
    }
    for line in when_lines(when, standing) {
        println!("{line}");
    }
    let tool = |name: &str| match facts.tools.iter().find(|t| t.name == name) {
        Some(t) if t.signed_in => "signed in",
        Some(t) if t.installed => "installed, not signed in",
        _ => "not installed",
    };
    println!("Claude Code: {}. Codex: {}.", tool("claude"), tool("codex"));
    if !facts::ready(&facts, protocol::Tool::Claude) && !facts::ready(&facts, protocol::Tool::Codex)
    {
        println!("Not ready: sign in to Claude Code or Codex on this machine.");
    }
    println!(
        "Slots: {} (recommended {}, most {})",
        rules.limits.slots, advice.recommended, advice.most
    );
    println!(
        "Used today: {} of {}. This week: {} of {}.",
        hm(today),
        hm(day_limit),
        hm(week),
        hm(week_limit)
    );
    if rules.folders.is_empty() {
        match crate::rules::work_dir() {
            Some(work) => println!(
                "Folder: none chosen, so jobs run in {} (add your own on this machine's page in Context).",
                work.display()
            ),
            None => println!("No folders allowed yet: set them on this machine's page in Context."),
        }
    } else {
        for f in &rules.folders {
            println!("Folder: {f}");
        }
    }
    Ok(())
}

/// What `status` says about the `when` rule in effect, local narrowing
/// included, and under `away` whether the computer counts as away now and why.
pub(crate) fn when_lines(when: protocol::When, standing: Option<idle::Standing>) -> Vec<String> {
    let mut lines = vec![match when {
        protocol::When::Never => "When: never. Nothing starts on this computer, your own asks included.".to_string(),
        protocol::When::Away => {
            "When: away. Bots and other people's work start only while you are away; your own asks start any time."
                .to_string()
        }
        protocol::When::Always => "When: always. Bots and other people's work may start any time.".to_string(),
    }];
    if let (protocol::When::Away, Some(s)) = (when, standing) {
        lines.push(format!("Right now: {}.", s.sentence()));
    }
    lines
}

fn hm(minutes: u64) -> String {
    format!("{}h {:02}m", minutes / 60, minutes % 60)
}
