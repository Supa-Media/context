//! The port against the JavaScript it was ported from, over a few thousand
//! made-up desks. Goes when the Electron app does.

use std::io::Write;
use std::process::{Command, Stdio};

use context_meetings::detect::{detect, next_state, DetectionSignals, DetectorState};
use serde_json::{json, Value};

const SCRIPT: &str = r#"
import { pathToFileURL } from "node:url";
const { detect, nextDetectorState } = await import(pathToFileURL(process.argv[1]));
let text = ""; for await (const part of process.stdin) text += part;
let state = { active: false, positives: 0, negatives: 0, source: null, since: null };
const out = JSON.parse(text).map((signals) => {
  const result = detect(signals);
  state = nextDetectorState(state, result, signals.now);
  return { result, state };
});
process.stdout.write(JSON.stringify(out));
"#;

/// A small generator, so a failure is the same failure every time.
struct Dice(u64);

impl Dice {
    fn roll(&mut self, sides: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) as usize % sides
    }

    fn pick(&mut self, from: &[&'static str]) -> &'static str {
        from[self.roll(from.len())]
    }
}

const PROCESSES: [&str; 12] = [
    "zoom.us",
    "CptHost",
    "Microsoft Teams",
    "MSTeams",
    "Slack",
    "Webex",
    "Discord",
    "FaceTime",
    "avconferenced",
    "Finder",
    "Meeting Center",
    "zoom.us.app",
];
const APPS: [&str; 9] = [
    "Google Chrome",
    "Arc",
    "Safari",
    "zoom.us",
    "Slack",
    "Microsoft Teams",
    "Discord",
    "FaceTime",
    "Webex",
];
const TITLES: [&str; 12] = [
    "Zoom Meeting",
    "Meet - abc-defg-hij",
    "Meet – Weekly sync",
    "Huddle with Ada",
    "Weekly | Microsoft Teams",
    "Webex Meeting",
    "Voice Connected",
    "Inbox (3)",
    "",
    "Zoom Workplace",
    "FaceTime",
    "Calendar | Microsoft Teams",
];
const URLS: [&str; 12] = [
    "https://meet.google.com/abc-defg-hij",
    "https://meet.google.com/landing",
    "https://us02web.zoom.us/j/123",
    "https://zoom.us/pricing",
    "https://teams.microsoft.com/l/meetup-join/x",
    "https://teams.live.com/meet/1",
    "https://acme.webex.com/meet/ada",
    "https://app.slack.com/huddle/T1/C1",
    "https://discord.com/channels/1/2",
    "https://example.com/",
    "not a url",
    "https://notzoom.us/j/123",
];

fn desk(dice: &mut Dice, minute: usize) -> Value {
    let processes: Vec<_> = (0..dice.roll(4)).map(|_| dice.pick(&PROCESSES)).collect();
    let windows: Vec<_> = (0..dice.roll(4))
        .map(|_| {
            let mut window = json!({ "app": dice.pick(&APPS), "title": dice.pick(&TITLES) });
            if dice.roll(2) == 0 {
                window["url"] = json!(dice.pick(&URLS));
            }
            if dice.roll(3) == 0 {
                window["focused"] = json!(true);
            }
            window
        })
        .collect();
    let events: Vec<_> = (0..dice.roll(3))
        .map(|index| {
            let starts = dice.roll(60);
            let mut event = json!({
                "id": format!("event-{index}"),
                "title": dice.pick(&["Planning", "1:1", "", "Lunch; with \u{b7} separators"]),
                "startsAt": format!("2026-12-24T10:{starts:02}:00.000Z"),
                "endsAt": format!("2026-12-24T11:{starts:02}:00.000Z"),
                "attendees": (0..dice.roll(4)).map(|n| json!({ "name": format!("P{n}") })).collect::<Vec<_>>(),
            });
            if dice.roll(2) == 0 {
                event["conferenceUrl"] = json!(dice.pick(&URLS));
            }
            event
        })
        .collect();
    json!({
        "now": format!("2026-12-24T10:{:02}:00.000Z", minute % 60),
        "processes": processes,
        "windows": windows,
        "microphoneInUse": dice.roll(2) == 0,
        "calendarEvents": events,
    })
}

/// JSON has one kind of number, and absent and null mean the same here.
fn plain(value: Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.into_iter()
                .filter(|(_, v)| !v.is_null())
                .map(|(k, v)| (k, plain(v)))
                .collect(),
        ),
        Value::Array(items) => items.into_iter().map(plain).collect(),
        Value::Number(number) => json!((number.as_f64().unwrap() * 1e6).round()),
        other => other,
    }
}

#[test]
fn the_port_agrees_with_the_original() {
    let mut dice = Dice(20_261_224);
    let desks: Vec<Value> = (0..4000).map(|minute| desk(&mut dice, minute)).collect();
    let original = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../../packages/meetings/src/detect.js"
    );
    let mut node = Command::new("node")
        .args(["--input-type=module", "-e", SCRIPT, original])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("this repository's tests need node");
    node.stdin
        .take()
        .unwrap()
        .write_all(json!(desks).to_string().as_bytes())
        .unwrap();
    let output = node.wait_with_output().unwrap();
    assert!(output.status.success());
    let theirs: Vec<Value> = serde_json::from_slice(&output.stdout).unwrap();

    let mut state = DetectorState::default();
    let mut detected = 0;
    for (desk, theirs) in desks.into_iter().zip(theirs) {
        let signals: DetectionSignals = serde_json::from_value(desk.clone()).unwrap();
        let result = detect(&signals);
        state = next_state(&state, &result, &signals.now);
        detected += usize::from(result.detected);
        let ours = json!({ "result": result, "state": state });
        assert_eq!(plain(ours), plain(theirs), "for {desk:#}");
    }
    assert!(
        (500..3500).contains(&detected),
        "the desks are too much alike: {detected}"
    );
}
