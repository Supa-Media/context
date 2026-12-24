# Texting from the person's own Mac

_Part of [Communications](../communications.md). See `docs/decisions/README.md` for the index._

### A text goes out from their Mac, as them, on their yes to that text (Dev, 2026-12-24)

Dev asked for "the ability to message people through a connected laptop", and
then settled the scope: no copy of the history, just "read and send messages
when the computer is available online". So `send_text` (v2 `send` action
`text`) sends one iMessage or SMS through Messages on the person's own Mac,
running the Rust desktop app. Project SUPA-345.

**The steps.**

1. The gateway asks whether a Mac is online (`macState`), then asks that Mac
   `texts.send_check`: may it send, and who is this number in its Contacts.
   Offline, off, or a missing permission is said now, before the person is
   asked anything.
2. The call is held (`sendTextGate.js`). The person reads the name, the
   number, the Mac and the exact words, and says yes in the app or, when Tex
   asked, in their chat.
3. On the yes, the gateway checks the name once more, then asks that same Mac
   `texts.send` once.
4. The Mac hands the words to Messages, reads the row Messages wrote in its
   own database, and answers `delivered`, `sent`, `not_delivered` or
   `unconfirmed`.

**Nobody else can cause one.** Only the owner of a personal workspace on a
private grant (`store.texts`), never a group chat, a routine, a dream or a
check-in. Every text is held: no earlier yes, preview or 👍 lets one through,
unlike an email. The tool's own handler sends nothing; the gate sends only the
approved record, and only for exactly the call it holds. No other file names
the op, and a test holds that. Any edit to the words or the number is a new
ask. If the number is under another name by the time of the yes, nothing goes.

**Never twice.** The approval is taken off the queue before the text is sent,
and its id is the send's id, which the Mac writes down before it asks Messages
and runs once. Nothing retries. A wait that ran out, a dropped connection or a
code the gateway does not know is told as "it may have gone, look in
Messages", never as "not sent".

**Nothing waits for a sleeping Mac.** A text said yes to while the Mac is
offline is over: a queue would send "on my way" tomorrow. The Mac also refuses
a request more than a minute old.

**"Delivered" is what the Mac's database says.** `osascript` answers success
for texts Messages later marks Not Delivered
([Jarvis#1305](https://github.com/nolanmak/Jarvis/issues/1305)), so its answer
is never the proof.

**One person at a time.** Sending to a group by its chat id reports success and
sends nothing on macOS 26
([imsg#90](https://github.com/openclaw/imsg/issues/90)), so groups are left
out until that can be proved.

**Permissions on the Mac.** Off until the person turns it on there. Turning it
on makes macOS ask to let Context control Messages (Automation). Full Disk
Access is needed too, to read what became of the text. The words and the
number reach the script as data on its input, never as script. A text
holding a character nobody sees (direction marks, zero-width spaces, tag
characters) is refused by the gateway and by the Mac. Once macOS has said no,
the Mac asks it again before the person is asked about the next text. At most 20 an
hour and 100 a day. The Mac keeps the ids of what it sent for a week, never a
number or a word.

**What a "simplification" would cost.** Letting a preview count as the yes, or
retrying a timeout, texts a real person something nobody approved or texts
them twice. Tests: `apps/mcp/test/sendTextGate.test.mjs` and
`apps/desktop-tauri/crates/messages-send/tests/sending.rs`. Every one uses a
made-up Mac or a made-up Messages; none texts anyone.

**Not proved yet.** A real send through Messages, which needs a Mac and its
owner's own yes, and whether the packaged app needs the
`com.apple.security.automation.apple-events` entitlement for the `osascript` it
starts. Its Info.plist must carry `NSAppleEventsUsageDescription`.
