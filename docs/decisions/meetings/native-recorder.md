# The Tauri desktop app records meetings in Rust

2026-12-24. Dev asked for the Electron app to be replaced with a Tauri one that
keeps meeting recording. The recorder is the crate
`apps/desktop-tauri/crates/meetings`. It has no Tauri in it. The app joins it to
the meeting queue in `app/src/meetings.rs`.

## The page never opens a microphone

A Mac's web view cannot capture the computer's own sound at all, so the hidden
capture window has no replacement. The crate opens both devices, cuts 20-second
WAV pieces, and sends them to the same transcription route as before. The page
still sees only words, levels and state.

WAV instead of Opus costs upload: 256 kbit/s for each side against roughly 30 to
60. It needs no encoder. An Opus encoder can come later without touching
anything else, because the gateway already takes both.

## The other people's audio has two routes on a Mac

- **macOS 14.2 and later:** a Core Audio process tap. It needs "System Audio
  Recording Only" and never Screen Recording. The functions are looked up at run
  time, because an app that links them does not launch on an older Mac.
- **macOS 13.0 to 14.1:** ScreenCaptureKit, which macOS files under Screen
  Recording. Only these Macs are asked about their screen, and no picture is
  read.

Both leave out this app's own sounds. If neither opens, the meeting is recorded
from the microphone alone and says so. A refusal is not remembered: the next
meeting tries again.

## A refused tap looks like silence

macOS reports no error when a tap is refused. It delivers zeros. The private
call that reads the permission is not used, because Apple can reject or break
it. Instead, exact zeros for 15 seconds while another app is playing makes the
crate rebuild the tap, which also mends taps that go quiet mid-call. After 30
seconds the person is told, in words that admit it is a guess, and the notice
goes away when sound arrives.

Test: `a_silent_tap_is_rebuilt_then_named_then_forgotten_when_sound_comes`.

## A crash costs the last few seconds, not the note

Audio is never written to disk, so a piece that had not been transcribed when
the app died is gone: at most the open 20 seconds and what was on its way.
Everything already transcribed is in the outbox. For a meeting this app started,
one small file holds its id, title and counts. The next launch files the ending
from it. A lock stops a second copy of the app from ending the first one's
meeting. A meeting the page started is the page's to recover, as it was.

Tests: `a_meeting_cut_off_by_a_kill_is_filed_at_the_next_launch`,
`audio_and_words_never_reach_this_crates_own_files`,
`a_second_copy_of_the_app_leaves_an_open_meeting_alone`.

## What changed on purpose

- A meeting that cannot be transcribed is not started from the menu bar. The
  notepad window it was typed into is gone. The page still takes typed meetings.
- `finalize` no longer carries `notes` for a meeting this app started. An empty
  value erased what the person had typed on the page.
- Notes from the menu bar say `transcription: cloud`. They said `none`.
- "Is the microphone in use" comes from Core Audio and leaves out this app's own
  recording on macOS 14 and later.
- A renewal that cannot get through costs the pieces sent meanwhile. It ended
  transcription for the whole meeting.
- A start that fails is not retried every five seconds for the rest of the call.

## How it is checked

`.github/workflows/desktop-meetings.yml` plays a tone on a real Mac and fails
unless each side heard what it should: both routes, a microphone changed
mid-recording, system audio refused, and the microphone refused. It writes the
permissions into that machine's privacy database, so it does not show that the
system's own question appears. That needs a person: `mac/build-test-app.sh`
builds a small app for it.

`a_meeting_goes_from_the_menu_bar_to_a_note` in `app/src/meetings.rs` takes real
sound through the queue to a pretend gateway. It is ignored by default because it
records from the computer it runs on.
