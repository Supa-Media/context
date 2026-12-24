# How the Rust app starts fast

_Part of [the desktop shell](../desktop.md)._

Dev asked for an app that is about 100 times faster and smaller. The app's own
code was never the slow part. The time went to downloading the page, running it,
and waiting for the server to say who is signed in. (Claude, for Dev,
2026-12-24.)

### The page starts from files on this computer, and stays `https://context.lc`

After the first launch the app keeps the console's files (`crates/mirror`). The
next launch builds the page's document in Rust and gives it to WebKit with
`https://context.lc/console` as its address. Only the script addresses change,
to `app://console/...`. A newer build is fetched behind the page, for the launch
after.

Loading the whole page from `app://console` looks simpler and signs everybody
out: storage, the sign-in and the gateway's list of allowed origins all belong
to `https://context.lc`. `tests/launch.rs` holds the address and the document.

If a kept script does not run, or nothing is drawn after ten seconds, the page
loads the hosted console once. A page with no network is left alone, because a
reload would only take away what it has.

The fonts the document asks for early are written into it. WebKit does not
draw until a font it was told to preload arrives, and at `https://context.lc`
the request goes through the console's service worker, which has to start first:
about 0.8 s on the test Mac, with the page's scripts already here. `launch.rs`
fails if the launch document asks the network for anything before it draws.

### The console is not packed into the installer

It would add 3.3 MB to a download of about 3 MB, and be out of date within
hours, since the console ships many times a day. The first launch downloads it
once instead.

### The console opens from this computer before the server confirms the session

This is the largest part of a signed-in launch. The notes, the tree and the page
were on the disk, and the first words still waited for the server to confirm the
session and send the list of workspaces.

In the Rust app `useRememberedContexts` answers with the list this computer
remembers, and the server's list replaces it. It extends the owner's
device-first rule of 2026-11-09, which already covered a note, a list and a
search. Three things bound it:

- A sign-in must still be on the device. Without one, the console's queries
  would go out before anybody had said who is asking.
- Signing out clears the list, and a list read before a sign-out is dropped.
- The server's answer always wins. If it says the session is over, the person
  goes to the sign-in page, as before.

So a person whose access ended can see what is already on their own disk for the
moment before the server answers. That was already true with the network off.

Electron, the phone and the browser are unchanged. `offlineRememberedHook.test.ts`
fails for each bound that is removed.

### One note is read, not the list

Opening a note asked for the list of every note first. The app's store answers
for one note, and the page asks it that way (`mirrorQuickRead.ts`).

### WebKit's own process starts first, not last

The window was up in under a second and stayed blank for more than another. None
of that was this app. A page is drawn by a process WebKit starts, which took
0.4 s to appear and up to 0.7 s to get ready on the test Mac, the same for a bare
web view with none of this app around it. WebKit starts it at the first
navigation, which has to wait for AppKit and the window.

`head_start.rs` asks for that process before AppKit begins launching, and the
window is built with the same configuration so it gets that one. The request is
a private WebKit call, asked for by name before it is sent: without it the app
starts as it did before.

The application menu, the menu bar icon and the sign-in wait until the window is
up. `Shell::finish_starting` does one piece to a turn of the event loop,
the window included. A process that has started does nothing until the app's main
thread is free to tell it what to do, so a launch done in one go hands back most
of the head start. Notifications are the exception: macOS delivers the press that started the app only to a
delegate set before launching ends.

### The window opens on a picture of the last screen

The console still takes a second to run. Until it has drawn, the window shows a
picture of what it last showed (`picture.rs`), and does not take clicks. The
picture goes when the page says it has drawn, and after four seconds whatever it
says.

It is off in the builds people get, behind the `last-look` feature, until Dev
says yes to it and the rules below have been tried by somebody who did not write
them.

A picture is a copy of somebody's notes outside the store they live in, so:

- **The page has to say yes, and says no by default.** `lastLook.ts` allows a
  saved note with nothing over it and no words in a text box. A folder's page is
  a no: it can hold a note open at its side, an area's mail and text boxes no
  save covers. An encrypted note, unsaved typing,
  mail (notes in a `mail` folder included), chats, the vault and anything in the right panel are never pictured, nor
  is a kind of page nobody has added. `lastLook.test.ts` has a row for each.
- The app asks on both sides of the snapshot and keeps it only if the page gave
  the same answer twice, so a screen that changed in between is not kept.
- It exists only while somebody is away from the window. Coming back deletes it,
  and a launch deletes it as it reads it, so a crash cannot leave an old one to
  be shown. A write that was cut short is deleted with it.
- The first no deletes the picture, in the background too. So does forgetting a workspace, and so does
  nobody being signed in, however that came about: the root layout says so for a
  sign-out, a switch of account and a session ended elsewhere alike. One that is
  being taken at that moment is not written. Nobody is shown the last person's.
- One picture, in the offline notes' own folder, which only this Mac account can
  open. If the offline store does not open, the page has no way to delete a
  picture, so none is kept.
  Unlike them it is left out of backups, because a backup would keep it after it
  was deleted here. If it cannot be left out it is not kept. No log names it.

It is shown only at the same size and in the same light or dark setting. The
window opens at the picture's size if that fits the screen.

The app cannot ask the server who is signed in before the window opens, and
neither can the console when it draws notes from this disk. Both go by the same
fact: the page has not said that nobody is signed in.

The time to the picture is not the time to the console. They are reported apart,
and only the second is compared with the Electron app.

### One letter doubled the main script

WebKit keeps a script at one byte a letter, unless it holds a single letter past
Latin-1, and then at two. The main script is 4.5 MB of plain ASCII, and had one
curly apostrophe, in a `String.raw` template the build cannot rewrite. It is
written as an escape now, which a regular expression reads the same way.
`asciiRawStrings.test.ts` fails if another arrives.

### What the numbers say

Ten launches each on cloud test Macs, signed out, the apps taking turns, medians
of the nine after the first (2026-12-24). The signed preview against the released
Electron app, v0.2.4:

| | Window, Electron | Window, Rust | Finished page, Electron | Finished page, Rust |
|---|---|---|---|---|
| Apple silicon, run 1 | 1.8 s | 0.8 s | 2.7 s | 3.8 s |
| Apple silicon, run 2 | 1.3 s | 0.5 s | 1.9 s | 3.0 s |
| Apple silicon, run 3 | 1.8 s | 1.0 s | 2.3 s | 3.7 s |
| Apple silicon, run 4 | 1.7 s | 0.9 s | 2.2 s | 3.4 s |
| Intel, one run | 2.4 s | 0.5 s | 3.3 s | 3.1 s |

The window is about twice as fast on Apple silicon and over four times on Intel.
The finished page is 1.1 to 1.4 s slower on Apple silicon and about level on
Intel. The head start and the local fonts, tried in runs 1 and 2 beside a build
without them, show no clear gain either way. Memory is about level: 209 to 213 MB
against 214 to 230 MB on Apple silicon, 201 against 196 MB on Intel.

On the Apple silicon runners WebKit's page process does the same steps with the
same priority far more slowly in many launches: even a one-line page starts about
0.1 s after the window in some and about 1 s in others. Processor and memory
speed taken just before each launch do not track it, and the Intel runner showed
no such split. A real Apple silicon Mac does not show the delay either, so the
finished-page numbers from those runners say little about a person's Mac.

One real Mac (M2 Pro, macOS 26.4.1, 2026-12-24), signed out, ten launches each
after the first, the apps taking turns, medians:

| | Electron | Rust |
|---|---|---|
| Window | 1.35 s | 0.51 s |
| Finished page | 1.86 s (1.45 to 1.99) | 1.63 s (1.34 to 1.85) |
| Memory | 240 MB | 252 MB |

Rust finished first in nine rounds of ten and used more memory in all ten. It is
one run on one Mac in ordinary use, with no notes loaded.

The same Mac an hour later, signed in with notes loaded, ten launches each after
the first:

| | Electron | Rust |
|---|---|---|
| Window | 1.21 s | 0.47 s |
| All but 2% of the page in place | 1.41 s | 0.90 s |
| Page filled in (8 rounds, worked out afterwards) | 2.8 s | 2.5 s |
| Memory | 506 MB (448 to 639) | 595 MB (451 to 988) |

The memory row was read while both apps were still downloading notes, so it says
little. [memory](./memory.md) has the figures with every note downloaded, and
what the page was filling itself with.
`apps/desktop-tauri/bench/RealMac.swift` is the program that did it.

Nor does it matter where the console's code comes from. The app's files, the
console's service worker, WebKit's own disk cache and the plain hosted page gave
3.0, 3.2, 3.2 and 2.9 s, with ranges that overlap, on a very fast network. The
kept copy earns its place on a slow network and with none.

What is left is the console's own code running. WebKit starts its page process
from nothing at each launch and reads the console's scripts again; nothing in
these runs suggests it keeps a compiled copy. Loading less script at launch is
the next real gain, and it would help the website as well.

### Measuring it

`.github/workflows/desktop-speed.yml` runs the released Electron app and this one
in turn on one Mac runner. Run it by hand, or put the `desktop-speed` label on a
pull request. The runner is a virtual machine, so compare the two apps with each
other and not with a person's Mac.
