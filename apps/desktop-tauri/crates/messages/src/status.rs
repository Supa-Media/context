//! What the console is told: counts, two times, the masked account and the
//! Mac's own name. Never a handle, a word of a text, or a path.
//!
//! These are `ImessageStatus` and `MessagesBackupView` of
//! `packages/desktop-bridge/src/messagesBackup.ts`, field for field.

use serde::Serialize;

use crate::gateway::Problem;
use crate::library::Permission;
use crate::text::{js_prefix, js_trim};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Off,
    NeedsPermission,
    NoMessages,
    NotConnected,
    Copying,
    UpToDate,
    Stopped,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub enabled: bool,
    pub permission: Permission,
    /// When a pass last sent something, Unix milliseconds.
    pub last_synced_at: Option<i64>,
    /// Always null: the backup says why in `backup.problem`.
    pub last_error: Option<String>,
    pub backup: Backup,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    pub phase: Phase,
    /// Rows of `chat.db` reached, and how many there are. Tapbacks count too.
    pub copied_rows: i64,
    pub total_rows: i64,
    /// The earliest text copied so far, Unix milliseconds.
    pub reached_back: Option<i64>,
    /// Only when `phase` is `Stopped`.
    pub problem: Option<Problem>,
    pub account: Option<String>,
    pub machine: Option<String>,
    pub files: Files,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Files {
    pub pictures: bool,
    pub videos: bool,
    /// Sent so far.
    pub bytes: i64,
}

/// `P:+15550104410` is shown as `+1 ••• 4410`, `E:ada@example.com` as `a••@example.com`.
pub fn mask_account(login: &str) -> Option<String> {
    let kind = login
        .get(..2)
        .filter(|kind| kind.eq_ignore_ascii_case("P:") || kind.eq_ignore_ascii_case("E:"));
    let value = js_trim(&login[kind.map_or(0, str::len)..]);
    if let Some((user, rest)) = value.split_once('@') {
        let domain = rest.split('@').next().filter(|domain| !domain.is_empty())?;
        return Some(format!("{}••@{domain}", user.chars().next()?));
    }
    let digits: String = value.chars().filter(char::is_ascii_digit).collect();
    let last = digits.get(digits.len().checked_sub(4)?..)?;
    let country = match digits.len().checked_sub(10) {
        Some(length) if length > 0 && value.starts_with('+') => format!("+{} ", &digits[..length]),
        _ => String::new(),
    };
    Some(format!("{country}••• {last}"))
}

/// `Sams-MacBook-Pro.local` as its owner reads it: `Sams MacBook Pro`.
pub fn machine_label(host: &str) -> Option<String> {
    let bare = match host
        .len()
        .checked_sub(6)
        .and_then(|at| host.split_at_checked(at))
    {
        Some((name, end)) if end.eq_ignore_ascii_case(".local") => name,
        _ => host,
    };
    let words: Vec<&str> = bare
        .split(|c: char| c == '-' || c == '_' || c.is_whitespace())
        .filter(|word| !word.is_empty())
        .collect();
    let name = words.join(" ");
    (!name.is_empty()).then(|| js_prefix(&name, 60).to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_account_is_never_shown_whole() {
        let masked = |login| mask_account(login);
        assert_eq!(masked("P:+15550104410").as_deref(), Some("+1 ••• 4410"));
        assert_eq!(
            masked("e:ada@example.com").as_deref(),
            Some("a••@example.com")
        );
        assert_eq!(masked("5550104410").as_deref(), Some("••• 4410"));
        assert_eq!(masked("P:123"), None);
        assert_eq!(masked("E:@example.com"), None);
        assert_eq!(masked("é"), None);
        assert_eq!(masked(""), None);
    }

    #[test]
    fn a_mac_is_named_as_its_owner_reads_it() {
        assert_eq!(
            machine_label("Sams-MacBook-Pro.local").as_deref(),
            Some("Sams MacBook Pro")
        );
        assert_eq!(
            machine_label("studio__2.LOCAL").as_deref(),
            Some("studio 2")
        );
        assert_eq!(machine_label("-.local"), None);
        assert_eq!(machine_label(&"a".repeat(80)).unwrap().len(), 60);
    }
}
