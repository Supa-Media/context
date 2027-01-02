//! Meetings turned off in the person's own workspace.

mod support;

use context_meetings::gateway::WriteKind;
use context_meetings::notices;
use context_meetings::protocol::new_meeting_id;
use support::bench::{bench, Bench};

/// Sabotage: drop the refusal in `record_now`, or ask it in `allowed` → fails.
#[test]
fn turned_off_the_menu_bar_records_nothing_and_what_runs_goes_on() {
    let Bench {
        world,
        service,
        settings,
        ..
    } = bench();
    settings.lock().unwrap().meetings_off = true;
    assert_eq!(service.record_now(None), Err(notices::MEETINGS_OFF));
    assert!(!service.recording() && world.outbox.of(WriteKind::Session).is_empty());

    settings.lock().unwrap().meetings_off = false;
    service.record_now(None).unwrap();
    settings.lock().unwrap().meetings_off = true;
    service.settings_changed();
    assert!(service.recording(), "turned off in the middle of one");
    assert!(service.end_meeting().is_some());
    assert!(
        !world.outbox.of(WriteKind::Finalize).is_empty(),
        "and it is filed"
    );

    // The page knows its switch first, so its own Record is not refused here.
    service
        .start_from_console(&new_meeting_id(), true, false)
        .unwrap();
    assert!(service.recording());
}
