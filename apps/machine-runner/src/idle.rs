//! Whether anyone is using this computer, for the `when: away` rule.
//!
//! "Away" is no keyboard or pointer input for five minutes, or no screen
//! session at all: a server nobody sits at is always away. On battery nothing
//! new starts under `away`, whatever the input says.
//!
//! The reading is a number of seconds and nothing else: never which keys,
//! which window or which app. A Mac is asked through `ioreg` (`HIDIdleTime`);
//! Linux through `xprintidle` where there is one, else the login manager's own
//! idle hint for this user's sessions. When there is a screen session and no
//! way to read it, the answer is `Unknown`, which counts as in use: a wrong
//! "away" would start work on a laptop its owner is typing on.
//!
//! Parsing is pure and tested on captured output; running the commands is thin.

use std::time::Duration;

/// How long without input before the computer counts as away.
pub const AWAY_AFTER_SECS: u64 = 5 * 60;

/// What the computer says about input.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Idle {
    /// No screen session: nobody can be sitting at it.
    NoScreen,
    /// Seconds since the last keyboard or pointer input.
    Seconds(u64),
    /// There is a screen session, and no way to read its idle time.
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Presence {
    pub idle: Idle,
    pub on_battery: bool,
}

impl Presence {
    /// What an assignment is checked against when nothing was read: in use.
    pub const UNREAD: Presence = Presence {
        idle: Idle::Unknown,
        on_battery: false,
    };
}

/// Where the computer stands for `away`, with why.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Standing {
    NoScreen,
    Idle(u64),
    InUse(u64),
    OnBattery,
    Unknown,
}

impl Standing {
    pub fn away(self) -> bool {
        matches!(self, Standing::NoScreen | Standing::Idle(_))
    }

    /// One camelCase word for `status --json`.
    pub fn word(self) -> &'static str {
        match self {
            Standing::NoScreen => "noScreen",
            Standing::Idle(_) => "idle",
            Standing::InUse(_) => "inUse",
            Standing::OnBattery => "onBattery",
            Standing::Unknown => "unknown",
        }
    }

    /// A sentence for `status`.
    pub fn sentence(self) -> String {
        match self {
            Standing::NoScreen => "away: no screen session, so nobody is at it".into(),
            Standing::Idle(s) => format!("away: no input for {s} seconds"),
            Standing::InUse(s) => format!(
                "in use: last input {s} seconds ago (away after {AWAY_AFTER_SECS})"
            ),
            Standing::OnBattery => "on battery: nothing new starts until it is plugged in".into(),
            Standing::Unknown => {
                "in use: there is a screen session and no way to read its idle time (install xprintidle)".into()
            }
        }
    }
}

/// Battery first: it holds work back even on a computer nobody is at.
pub fn standing(p: &Presence) -> Standing {
    if p.on_battery {
        return Standing::OnBattery;
    }
    match p.idle {
        Idle::NoScreen => Standing::NoScreen,
        Idle::Seconds(s) if s >= AWAY_AFTER_SECS => Standing::Idle(s),
        Idle::Seconds(s) => Standing::InUse(s),
        Idle::Unknown => Standing::Unknown,
    }
}

/// `ioreg -c IOHIDSystem`: `"HIDIdleTime" = <nanoseconds>`, as seconds.
pub fn parse_ioreg(text: &str) -> Option<u64> {
    text.lines()
        .filter_map(|l| {
            let (key, value) = l.split_once('=')?;
            if key.trim().trim_start_matches(['|', ' ']).trim() != "\"HIDIdleTime\"" {
                return None;
            }
            value.trim().parse::<u64>().ok()
        })
        // Several HID entries can each carry one; the most recent input wins.
        .min()
        .map(|ns| ns / 1_000_000_000)
}

/// `xprintidle`: milliseconds, as seconds.
pub fn parse_xprintidle(text: &str) -> Option<u64> {
    text.trim().parse::<u64>().ok().map(|ms| ms / 1000)
}

/// The ids of `uid`'s sessions in `loginctl list-sessions --no-legend`, whose
/// first two columns are the session and the uid in every version.
pub fn parse_session_list(text: &str, uid: u32) -> Vec<String> {
    text.lines()
        .filter_map(|l| {
            let mut cols = l.split_whitespace();
            let id = cols.next()?;
            let owner = cols.next()?.parse::<u32>().ok()?;
            let plain = id.len() <= 32 && id.bytes().all(|b| b.is_ascii_alphanumeric());
            (owner == uid && plain).then(|| id.to_string())
        })
        .collect()
}

/// One session, from `loginctl show-session <id> -p ...`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SessionFacts {
    pub kind: String,
    pub class: String,
    pub state: String,
    pub seat: String,
    pub idle_hint: Option<bool>,
    /// Microseconds since the epoch.
    pub idle_since_us: u64,
}

pub fn parse_session(text: &str) -> SessionFacts {
    let mut s = SessionFacts::default();
    for line in text.lines() {
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = value.trim();
        match key.trim() {
            "Type" => s.kind = value.into(),
            "Class" => s.class = value.into(),
            "State" => s.state = value.into(),
            "Seat" => s.seat = value.into(),
            "IdleHint" => {
                s.idle_hint = match value {
                    "yes" => Some(true),
                    "no" => Some(false),
                    _ => None,
                }
            }
            "IdleSinceHint" => s.idle_since_us = value.parse().unwrap_or(0),
            _ => {}
        }
    }
    s
}

impl SessionFacts {
    /// A session someone can sit at: a graphical one, or one on a seat (the
    /// machine's own console). An SSH login is neither.
    fn at_a_screen(&self) -> bool {
        self.class == "user"
            && self.state != "closing"
            && (matches!(self.kind.as_str(), "x11" | "wayland" | "mir") || !self.seat.is_empty())
    }
}

/// The login manager's answer for this user's sessions. No session at a screen
/// is `NoScreen` unless a display is set (`has_display`), which says there is
/// one the login manager does not know. The hint only says "idle since": a
/// session not yet marked idle reads as zero seconds, in use.
pub fn from_sessions(sessions: &[SessionFacts], now_us: u64, has_display: bool) -> Idle {
    let screens: Vec<&SessionFacts> = sessions.iter().filter(|s| s.at_a_screen()).collect();
    if screens.is_empty() {
        return if has_display {
            Idle::Unknown
        } else {
            Idle::NoScreen
        };
    }
    let mut least: Option<u64> = None;
    for s in screens {
        let secs = match s.idle_hint {
            Some(true) if s.idle_since_us > 0 => now_us.saturating_sub(s.idle_since_us) / 1_000_000,
            Some(false) => 0,
            // Idle with no time, or no hint at all: cannot tell.
            _ => return Idle::Unknown,
        };
        least = Some(least.map_or(secs, |l| l.min(secs)));
    }
    least.map_or(Idle::Unknown, Idle::Seconds)
}

/// A command's stdout, or None when it is missing, fails or takes too long.
async fn output_of(program: &str, args: &[&str]) -> Option<String> {
    let mut cmd = tokio::process::Command::new(program);
    cmd.args(args)
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(3), cmd.output())
        .await
        .ok()?
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

fn has_display() -> bool {
    ["DISPLAY", "WAYLAND_DISPLAY"]
        .iter()
        .any(|k| std::env::var_os(k).is_some_and(|v| !v.is_empty()))
}

async fn read_idle() -> Idle {
    if cfg!(target_os = "macos") {
        return output_of("ioreg", &["-c", "IOHIDSystem"])
            .await
            .and_then(|t| parse_ioreg(&t))
            .map_or(Idle::Unknown, Idle::Seconds);
    }
    let display = has_display();
    if display && crate::facts::which("xprintidle").is_some() {
        if let Some(secs) = output_of("xprintidle", &[])
            .await
            .and_then(|t| parse_xprintidle(&t))
        {
            return Idle::Seconds(secs);
        }
    }
    if crate::facts::which("loginctl").is_none() {
        // No login manager to ask: a display says someone may be there.
        return if display {
            Idle::Unknown
        } else {
            Idle::NoScreen
        };
    }
    let Some(list) = output_of("loginctl", &["list-sessions", "--no-legend"]).await else {
        return if display {
            Idle::Unknown
        } else {
            Idle::NoScreen
        };
    };
    let mut sessions = vec![];
    for id in parse_session_list(&list, uid()) {
        let args = [
            "show-session",
            id.as_str(),
            "-p",
            "Type",
            "-p",
            "Class",
            "-p",
            "State",
            "-p",
            "Seat",
            "-p",
            "IdleHint",
            "-p",
            "IdleSinceHint",
        ];
        if let Some(text) = output_of("loginctl", &args).await {
            sessions.push(parse_session(&text));
        }
    }
    let now_us = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_micros() as u64)
        .unwrap_or(0);
    from_sessions(&sessions, now_us, display)
}

#[cfg(unix)]
fn uid() -> u32 {
    // SAFETY: getuid has no preconditions and cannot fail.
    unsafe { libc::getuid() }
}

#[cfg(not(unix))]
fn uid() -> u32 {
    0
}

/// Reads the computer now: a few short commands, each given three seconds.
pub async fn presence() -> Presence {
    Presence {
        idle: read_idle().await,
        on_battery: !crate::awake::on_mains_power().await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Captured from `ioreg -c IOHIDSystem` on a Mac (trimmed).
    const IOREG: &str = r#"+-o Root  <class IORegistryEntry, id 0x100000100, retain 28>
  +-o J314sAP  <class IOPlatformExpertDevice, id 0x100000118, registered, matched, active, busy 0 (1234 ms), retain 40>
    +-o IOResources  <class IOResources, id 0x100000117, registered, matched, active, busy 0 (0 ms), retain 80>
      +-o IOHIDSystem  <class IOHIDSystem, id 0x100000b1d, registered, matched, active, busy 0 (0 ms), retain 12>
        | {
        |   "CFBundleIdentifier" = "com.apple.iokit.IOHIDSystem"
        |   "HIDIdleTime" = 412345678901
        |   "IOClass" = "IOHIDSystem"
        |   "HIDParameters" = {"HIDClickTime"=500000000,"HIDIdleTimeNotValid"=7}
        | }
"#;

    #[test]
    fn a_macs_idle_time_is_read_in_seconds() {
        assert_eq!(parse_ioreg(IOREG), Some(412));
        assert_eq!(
            parse_ioreg("        |   \"HIDIdleTime\" = 950000000\n"),
            Some(0)
        );
        // Two entries: the most recent input wins.
        assert_eq!(
            parse_ioreg("\"HIDIdleTime\" = 900000000000\n\"HIDIdleTime\" = 2000000000\n"),
            Some(2)
        );
    }

    #[test]
    fn output_without_an_idle_time_reads_as_nothing_not_as_away() {
        for text in [
            "",
            "+-o IOHIDSystem\n",
            "\"HIDIdleTime\" = soon\n",
            "\"NotHIDIdleTime\" = 999999999999999\n",
            "\"HIDIdleTimeNotValid\" = 999999999999999\n",
        ] {
            assert_eq!(parse_ioreg(text), None, "{text:?}");
        }
    }

    #[test]
    fn xprintidle_is_milliseconds() {
        assert_eq!(parse_xprintidle("301234\n"), Some(301));
        assert_eq!(parse_xprintidle("12\n"), Some(0));
        assert_eq!(parse_xprintidle("couldn't open display\n"), None);
        assert_eq!(parse_xprintidle(""), None);
    }

    /// Captured from `loginctl list-sessions --no-legend`, old and new column sets.
    #[test]
    fn only_this_users_sessions_are_listed() {
        let old = "     2 1000 sam  seat0 tty2\n    c1  120 gdm  seat0 tty1\n    14 1000 sam        pts/0\n";
        assert_eq!(parse_session_list(old, 1000), ["2", "14"]);
        let new = "      3 1000 sam seat0 2112 user tty2 no -\n     c2  120 gdm seat0 1650 greeter tty1 no -\n";
        assert_eq!(parse_session_list(new, 1000), ["3"]);
        assert!(parse_session_list(new, 1001).is_empty());
        assert!(parse_session_list("No sessions.\n", 1000).is_empty());
        // An id is passed to a command: nothing but letters and digits.
        assert!(parse_session_list("--help 1000 sam\n", 1000).is_empty());
    }

    const NOW_US: u64 = 1_800_000_000_000_000;

    fn session(text: &str) -> SessionFacts {
        parse_session(text)
    }

    #[test]
    fn a_session_is_read_from_show_session() {
        let s = session("Type=wayland\nClass=user\nState=active\nSeat=seat0\nIdleHint=yes\nIdleSinceHint=1799999400000000\n");
        assert_eq!(
            s,
            SessionFacts {
                kind: "wayland".into(),
                class: "user".into(),
                state: "active".into(),
                seat: "seat0".into(),
                idle_hint: Some(true),
                idle_since_us: 1_799_999_400_000_000,
            }
        );
    }

    #[test]
    fn a_graphical_session_marked_idle_counts_its_seconds() {
        let s = session("Type=wayland\nClass=user\nState=active\nSeat=seat0\nIdleHint=yes\nIdleSinceHint=1799999400000000\n");
        assert_eq!(from_sessions(&[s], NOW_US, false), Idle::Seconds(600));
    }

    #[test]
    fn a_session_not_marked_idle_is_in_use() {
        let s = session(
            "Type=x11\nClass=user\nState=active\nSeat=seat0\nIdleHint=no\nIdleSinceHint=0\n",
        );
        assert_eq!(from_sessions(&[s], NOW_US, true), Idle::Seconds(0));
    }

    #[test]
    fn the_most_recently_used_session_decides() {
        let idle = session("Type=x11\nClass=user\nState=online\nSeat=seat0\nIdleHint=yes\nIdleSinceHint=1799999000000000\n");
        let busy = session(
            "Type=wayland\nClass=user\nState=active\nSeat=seat1\nIdleHint=no\nIdleSinceHint=0\n",
        );
        assert_eq!(
            from_sessions(&[idle, busy], NOW_US, false),
            Idle::Seconds(0)
        );
    }

    /// A server reached over SSH: sessions, none at a screen.
    #[test]
    fn ssh_sessions_alone_are_no_screen() {
        let ssh =
            session("Type=tty\nClass=user\nState=active\nSeat=\nIdleHint=no\nIdleSinceHint=0\n");
        assert_eq!(
            from_sessions(std::slice::from_ref(&ssh), NOW_US, false),
            Idle::NoScreen
        );
        assert_eq!(from_sessions(&[], NOW_US, false), Idle::NoScreen);
        // A display the login manager does not know of: someone may be there.
        assert_eq!(from_sessions(&[ssh], NOW_US, true), Idle::Unknown);
        assert_eq!(from_sessions(&[], NOW_US, true), Idle::Unknown);
    }

    /// Someone typing at the machine's own console is at it.
    #[test]
    fn a_console_login_on_a_seat_is_a_screen_session() {
        let console = session(
            "Type=tty\nClass=user\nState=active\nSeat=seat0\nIdleHint=no\nIdleSinceHint=0\n",
        );
        assert_eq!(from_sessions(&[console], NOW_US, false), Idle::Seconds(0));
    }

    #[test]
    fn a_greeter_or_a_closing_session_is_nobody() {
        let greeter = session(
            "Type=wayland\nClass=greeter\nState=active\nSeat=seat0\nIdleHint=no\nIdleSinceHint=0\n",
        );
        let closing = session(
            "Type=x11\nClass=user\nState=closing\nSeat=seat0\nIdleHint=no\nIdleSinceHint=0\n",
        );
        assert_eq!(
            from_sessions(&[greeter, closing], NOW_US, false),
            Idle::NoScreen
        );
    }

    #[test]
    fn a_screen_session_that_cannot_be_read_is_unknown_never_away() {
        let no_hint = session("Type=x11\nClass=user\nState=active\nSeat=seat0\n");
        assert_eq!(from_sessions(&[no_hint], NOW_US, false), Idle::Unknown);
        let no_time = session(
            "Type=x11\nClass=user\nState=active\nSeat=seat0\nIdleHint=yes\nIdleSinceHint=0\n",
        );
        assert_eq!(from_sessions(&[no_time], NOW_US, false), Idle::Unknown);
    }

    #[test]
    fn away_is_five_minutes_without_input_or_no_screen_and_never_on_battery() {
        let p = |idle, on_battery| Presence { idle, on_battery };
        assert_eq!(standing(&p(Idle::NoScreen, false)), Standing::NoScreen);
        assert_eq!(standing(&p(Idle::Seconds(300), false)), Standing::Idle(300));
        assert_eq!(
            standing(&p(Idle::Seconds(299), false)),
            Standing::InUse(299)
        );
        assert_eq!(standing(&p(Idle::Unknown, false)), Standing::Unknown);
        for idle in [
            Idle::NoScreen,
            Idle::Seconds(9000),
            Idle::Seconds(1),
            Idle::Unknown,
        ] {
            assert_eq!(standing(&p(idle, true)), Standing::OnBattery);
        }
        assert!(Standing::NoScreen.away() && Standing::Idle(300).away());
        for s in [Standing::InUse(1), Standing::OnBattery, Standing::Unknown] {
            assert!(!s.away(), "{s:?}");
        }
        assert!(!standing(&Presence::UNREAD).away());
    }
}
