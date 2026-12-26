//! Reading what the Mac's tools print. Kept apart from running them so it is
//! tested on every platform.

#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use serde_json::Value;

use super::{Refused, Windows};
use crate::detect::{CalendarEvent, WindowSignal};

/// An address without its query or fragment: those carry passwords and tokens.
fn redact_url(raw: &str) -> Option<String> {
    let url = url::Url::parse(raw)
        .ok()
        .filter(|url| matches!(url.scheme(), "http" | "https"))?;
    Some(format!(
        "{}{}",
        url.origin().ascii_serialization(),
        url.path()
    ))
}

pub fn processes(stdout: &str) -> Vec<String> {
    let mut names: Vec<String> = stdout
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(|line| {
            line.rsplit('/')
                .find(|part| !part.is_empty())
                .unwrap_or(line)
                .to_owned()
        })
        .collect();
    names.sort();
    names.dedup();
    names
}

fn payload(stdout: &str, list: &str) -> Result<(Value, Vec<Value>), Refused> {
    let mut payload: Value = serde_json::from_str(stdout)
        .map_err(|_| Refused::Failed("printed something that is not JSON".into()))?;
    match payload.get_mut(list).map(Value::take) {
        Some(Value::Array(items)) => Ok((payload, items)),
        _ => Err(Refused::Failed("printed the wrong shape".into())),
    }
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or("").to_owned()
}

pub fn windows(stdout: &str) -> Result<Windows, Refused> {
    let (payload, items) = payload(stdout, "windows")?;
    let attempts = payload["titleAttempts"].as_u64().unwrap_or(0);
    // Every app refusing is a missing permission, not an empty desktop.
    if items.is_empty() && attempts > 0 && payload["titleRefusals"].as_u64() == Some(attempts) {
        return Err(Refused::Permission);
    }
    let windows = items
        .iter()
        .filter(|item| !text(&item["app"]).is_empty())
        .map(|item| WindowSignal {
            app: text(&item["app"]),
            title: text(&item["title"]),
            url: item["url"].as_str().and_then(redact_url),
            focused: item["focused"] == true,
        })
        .collect();
    Ok(Windows {
        windows,
        tab_url_refusals: payload["tabUrlRefusals"].as_u64().unwrap_or(0),
    })
}

pub fn calendar(stdout: &str) -> Result<Vec<CalendarEvent>, Refused> {
    let (payload, items) = payload(stdout, "events")?;
    let calendars = payload["calendarCount"].as_u64().unwrap_or(0);
    // An add-only grant lists the calendars and hides everything in them.
    if calendars > 0 && payload["refusedCount"].as_u64() == Some(calendars) {
        return Err(Refused::Permission);
    }
    Ok(items
        .iter()
        .map(|item| CalendarEvent {
            id: text(&item["id"]),
            title: text(&item["title"]),
            starts_at: text(&item["startsAt"]),
            ends_at: text(&item["endsAt"]),
            conference_url: item["conferenceUrl"].as_str().and_then(redact_url),
            attendees: Vec::new(),
        })
        .filter(|event| {
            !event.id.is_empty() && !event.starts_at.is_empty() && !event.ends_at.is_empty()
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn processes_are_leaf_names_once_each() {
        assert_eq!(
            processes("zoom.us\n/usr/sbin/coreaudiod\n\nzoom.us\n"),
            ["coreaudiod", "zoom.us"]
        );
    }

    #[test]
    fn a_tab_keeps_its_place_and_loses_its_secrets() {
        let read = windows(
            r#"{"windows":[{"app":"Arc","title":"Call","url":"https://zoom.us/j/1?pwd=hunter2#x","focused":true},
                {"app":"","title":"dropped"},{"app":"Safari","url":"file:///etc/passwd"}],"tabUrlRefusals":2}"#,
        )
        .unwrap();
        assert_eq!(read.windows.len(), 2);
        assert_eq!(read.windows[0].url.as_deref(), Some("https://zoom.us/j/1"));
        assert!(read.windows[0].focused);
        assert_eq!(read.windows[1].url, None);
        assert_eq!(read.tab_url_refusals, 2);
    }

    #[test]
    fn every_app_refusing_is_a_permission_and_an_empty_desktop_is_not() {
        let refused = r#"{"windows":[],"titleAttempts":3,"titleRefusals":3}"#;
        assert_eq!(windows(refused), Err(Refused::Permission));
        assert_eq!(
            windows(r#"{"windows":[],"titleAttempts":0,"titleRefusals":0}"#),
            Ok(Windows::default())
        );
    }

    #[test]
    fn an_add_only_calendar_grant_is_told_from_an_empty_day() {
        assert_eq!(
            calendar(r#"{"events":[],"calendarCount":2,"refusedCount":2}"#),
            Err(Refused::Permission)
        );
        assert_eq!(
            calendar(r#"{"events":[],"calendarCount":2,"refusedCount":1}"#),
            Ok(vec![])
        );
        assert_eq!(
            calendar(r#"{"events":[{"id":"a","title":"No times"}]}"#),
            Ok(vec![])
        );
    }

    #[test]
    fn a_tool_that_prints_nonsense_is_a_failure() {
        for nonsense in ["", "null", "[]", "{}", "execution error"] {
            assert!(
                matches!(windows(nonsense), Err(Refused::Failed(_))),
                "{nonsense}"
            );
            assert!(
                matches!(calendar(nonsense), Err(Refused::Failed(_))),
                "{nonsense}"
            );
        }
    }
}
