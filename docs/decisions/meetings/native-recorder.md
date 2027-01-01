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

2027-01-01. After those 15 seconds the recorder now changes to ScreenCaptureKit,
on any Mac where Screen Recording is **already** allowed for Context, and stays
there for the rest of the meeting. A person who sees Context switched on in the
upper list of "Screen & System Audio Recording" has allowed the screen, which
the tap does not use: it needs "System Audio Recording Only", the lower list. So
the app could look allowed and record silence. Without Screen Recording nothing
changes, and nobody is asked about their screen. macOS shows its own screen
recording sign while this route is open. Going back to only rebuilding the tap
would bring the silent recordings back.

Tests: `a_silent_tap_is_left_for_the_other_way_and_the_meeting_stays_there`,
`another_way_that_will_not_open_is_tried_once_and_the_person_is_told`, and
`other-route` in `mac/check-devices.sh`.

## Windows and Linux

2026-12-24. On both, a meeting starts from Record. Noticing one is still only on
a Mac, as in the Electron app.

- **Windows** records through WASAPI. The other people come from process
  loopback: all sound but this app's own, on whichever device plays it.
  Microsoft promises that from build 20348, so an older Windows records the
  default speakers instead. Windows moves both streams when the default device
  changes. Loopback delivers nothing while nothing plays, so the recorder writes
  silence for that time, or later words would land too early.
- Windows asks nobody about the microphone on a desktop app's behalf. One switch
  lets desktop apps in or turns them away, and the notice names it.
- **Linux** records through `parec`, which stays with a device after the person
  picks another. The default is asked about every two seconds and the stream
  opened again when it moves. `parec` and `pactl` come from `pulseaudio-utils`.

Tests: `a_headset_plugged_in_mid_meeting_is_followed`,
`silence_fills_the_time_nothing_plays_and_no_more`, and the `windows` job in
`desktop-meetings.yml`.

## Audio that could not be sent waits on the computer

2026-12-24. The recorder dropped a piece it could not send, as the Electron app
did, so words spoken offline were lost. It now follows the owner's rule for the
phone ([capture-plumbing](./capture-plumbing.md), *Audio nobody has transcribed
yet is kept on the device*). `src/spool.rs` keeps the files and
`src/transcribe.rs` sends them.

- Each piece is written down before it is sent, and removed once its words are
  in the meeting queue. There is no limit on how much or how long.
- **The note waits for its audio.** The gateway takes no more words once a note
  is written, so the ending is held until no piece is waiting. This covers a
  meeting the page started, whose late words the recorder files itself.
- Waiting audio goes at launch, when the connection changes, every 30 seconds,
  and after any piece gets through. One at a time, the oldest meeting first.
- A piece the gateway refuses is set aside: kept, not sent again, and no longer
  holding the note. So is one that fails three times while others get through.
  An outage never counts against a piece.
- When transcription is off for the account, or the gateway has none, the
  meeting's waiting audio is deleted, because nobody would ever turn it into
  words. Only after ten minutes of that answer and no other: the gateway says
  the same when it could not look the account up. An answer without one of the
  gateway's own codes came from a proxy or a sign-in page, and costs nothing.
- The page is told how many pieces are waiting (`audioWaiting`), when it stops a
  meeting and when it asks for the note. Above zero it leaves the note to the
  recorder and does not call the meeting empty.

- Each meeting keeps its owner, set when it begins, and its audio is sent on that
  person's connection like the rest of it
  ([meeting-outbox](../desktop/meeting-outbox.md), *Each meeting keeps its
  owner*). Test: `tests/owner.rs`.

The files are sealed with AES-256-GCM, each bound to its meeting and its place in
it, under a key in the system's keychain. The phone does not seal its own. A
computer's disk is easier to read from another program or a backup. With no
keychain, nothing is kept and the person is told that audio was lost.

Not done yet: nothing deletes waiting audio when somebody signs out, because the
app has no sign-out that reaches the recorder. "Disconnect this machine" keeps
it, as it keeps the meeting queue.

Tests: `tests/offline.rs`, above all
`words_spoken_offline_reach_the_note_once_the_network_is_back`,
`the_pages_note_waits_too_and_its_late_words_go_to_its_workspace`,
`one_bad_piece_does_not_hold_the_note_for_ever` and
`an_outage_is_not_the_audios_fault`.

## A meeting ends when it is ended

The end time was taken after the last pieces had been answered, up to 45 seconds
late. It is taken when the microphone closes.

Test: `a_meeting_ends_when_it_was_ended_and_not_when_the_last_words_came_back`.

## A crash costs the open piece, not the note

What the app was recording when it died is gone: at most 20 seconds. Everything
cut before that is in the queue or waiting on disk. For a meeting this app
started, one small file holds its id, title and counts. The next launch files the
ending from it. A lock stops a second copy of the app from ending the first one's
meeting or sending its audio. A meeting the page started is the page's to
recover, as it was.

Tests: `a_meeting_cut_off_by_a_kill_is_filed_at_the_next_launch`,
`an_app_killed_offline_sends_the_audio_at_its_next_launch`,
`a_second_copy_of_the_app_leaves_an_open_meeting_alone`.

## What changed on purpose

- A meeting that cannot be transcribed is not started from the menu bar. The
  notepad window it was typed into is gone. The page still takes typed meetings.
- `finalize` no longer carries `notes` for a meeting this app started. An empty
  value erased what the person had typed on the page.
- Notes from the menu bar say `transcription: cloud`. They said `none`.
- "Is the microphone in use" comes from Core Audio and leaves out this app's own
  recording on macOS 14 and later.
- A renewal that cannot get through costs nothing. It ended transcription for
  the whole meeting.
- Audio goes to the workspace the page files the meeting in. It always went to
  the person's own, which does not know a meeting filed elsewhere.
- A start that fails is not retried every five seconds for the rest of the call.

## How it is checked

`.github/workflows/desktop-meetings.yml` plays a tone on a real Windows, with the
microphone allowed and refused, and on a real Mac. The Mac job fails
unless each side heard what it should: both routes, a microphone changed
mid-recording, system audio refused, and the microphone refused. It writes the
permissions into that machine's privacy database, so it does not show that the
system's own question appears. That needs a person: `mac/build-test-app.sh`
builds a small app for it.

`a_meeting_goes_from_the_menu_bar_to_a_note` in `app/src/meetings.rs` takes real
sound through the queue to a pretend gateway, once online and once with nobody
answering until the meeting is over. It is ignored by default because it
records from the computer it runs on.
