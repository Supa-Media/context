//! The TypeScript contract is the author. These read it and fail on drift.

use context_desktop_bridge::{channels, types::is_meeting_id, window, BRIDGE_VERSION};

fn read(path: &str) -> String {
    let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../../packages/");
    std::fs::read_to_string(format!("{root}{path}")).unwrap()
}

fn constant<'a>(source: &'a str, name: &str) -> &'a str {
    let rest = source
        .split(&format!("export const {name} = "))
        .nth(1)
        .unwrap();
    rest.split(';').next().unwrap()
}

#[test]
fn the_version_is_the_contracts() {
    let contract = read("desktop-bridge/src/contract.ts");
    assert_eq!(
        constant(&contract, "BRIDGE_VERSION"),
        BRIDGE_VERSION.to_string()
    );
}

#[test]
fn every_channel_is_the_contracts_and_none_is_missing() {
    let contract = read("desktop-bridge/src/contract.ts");
    let object = contract
        .split("export const BRIDGE_CHANNELS = Object.freeze({")
        .nth(1)
        .unwrap()
        .split("});")
        .next()
        .unwrap();
    let mut declared: Vec<&str> = object
        .split('"')
        .filter(|part| part.starts_with("context:"))
        .collect();
    let mut here: Vec<&str> = [channels::ASKED, channels::PUSHED, channels::IN_PRELOAD].concat();
    declared.sort_unstable();
    here.sort_unstable();
    assert_eq!(declared, here);
}

#[test]
fn the_window_leaves_the_room_the_page_reserves() {
    let layout = read("desktop-bridge/src/layout.ts");
    assert_eq!(constant(&layout, "SHELL_MIN_PAGE_WIDTH_PX"), "880");
    assert_eq!(window::MIN_PAGE_WIDTH, 880.0);
    assert!(layout.contains("x: 12,\n  y: 16,"));
    assert_eq!(window::TRAFFIC_LIGHTS, (12.0, 16.0));
}

#[test]
fn a_meeting_id_is_the_protocols() {
    let protocol = read("meetings/src/protocol.js");
    assert_eq!(constant(&protocol, "MEETING_ID_PREFIX"), "\"mtg_\"");
    assert_eq!(constant(&protocol, "MEETING_ID_LENGTH"), "20");
    assert_eq!(
        constant(&protocol, "MEETING_ID_ALPHABET"),
        "\"0123456789abcdefghjkmnpqrstvwxyz\""
    );
    assert!(is_meeting_id("mtg_abcdefghjkmnpqrstv23"));
    for bad in [
        "",
        "mtg_",
        "mtg_abcdefghjkmnpqrstv2",
        "mtg_abcdefghjkmnpqrstv234",
        "a/../../../mcp#",
        "mtg_../../../mcp#aaaaaaa",
        "MTG_abcdefghjkmnpqrstv23",
    ] {
        assert!(!is_meeting_id(bad), "{bad}");
    }
}
