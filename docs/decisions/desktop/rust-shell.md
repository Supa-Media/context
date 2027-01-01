# The Rust shell

_Part of [the desktop shell](../desktop.md)._

Dev chose Tauri to replace the Electron app on 2026-12-24. The app is in
`apps/desktop-tauri`. `apps/desktop` stays the shipped app until this one is
proven. Obsidian plugins are not carried over.

What did not change: the shell still loads the hosted console, sign-in still
stays in the page, the machine's grant still never reaches it, and
`window.desktop` is still version 12 of the same contract, over the Electron
app's own `core/shell/bridge.ts`. The console needs no second code path.

What follows is where WebKit made a decision different.

### The origin check is a permission, and then a check of the window

Electron gives the main process the frame that sent a message. Tauri does not
give it to a command. So the three commands are named in `app/build.rs`, which
puts them under Tauri's permission check, and one capability allows them to the
console's origin and to the `app:` scheme. That check reads the asking frame's
address. The command then checks the window's own address. No other Tauri command
is allowed to any page.

A simplification that drops `AppManifest::commands` makes every command callable
by every page in the window. `window::tests::the_pattern_is_the_console_and_no_neighbour`
and `bridge/tests/origin.rs` hold the two checks.

### A navigation is checked when it starts and again when it commits

WebKit's hook gives an address and not whether it is for the window or a frame.
The console's own frames must load, so their addresses are allowed to start. If
one of them commits in the window itself, the window goes back to the console.
In between, that page has no bridge, because the window's address is not the
pinned one. Held by `page::tests`.

A site page's embeds are let through by name: the services our embed frame draws
at once, each by host and path. Any other service's embed stays empty in this app.
Letting a frame go anywhere once an embed is open was written and dropped
(2026-12-31): the hook can't tell a frame from the window, so an ordinary link
beside the embed would move the window to a stranger's page, and that page could
keep the trip home from finishing. `the_embeds_drawn_at_once_are_the_ones_let_through`
fails when the site's list changes and this one was not looked at.

### The page has no way to ask for the screen

`on_permission_request` refuses every request it hears about, and on a Mac wry
does not tell it about the screen: WebKit showed its own picker, and on an Apple
silicon Mac the app went away. So the window turns WebKit's
`_screenCaptureEnabled` setting off and `getDisplayMedia` does not exist in any
page or frame. WebKit's private permission method would also refuse, but it
starts at macOS 13 and this app runs on 12. A script that deletes the function
is weaker, because a new frame has it again. Meetings record through the bridge
and are not touched. Held by `--smoke-load`, which asks the live page on a Mac
and fails if the function is there.

### The window is painted in the console's own colour

The window is up before its page has drawn, so for up to a second it shows its
own background. That was always the dark ground, a black flash for anybody whose
console is light, at each launch and each time a page that was let go comes
back. Now it is the ground the page will paint: what was chosen in the console,
or the system's theme. The choice is in the page's storage, out of reach before
there is a page, so the last one seen is kept in the data folder as `appearance`
(`app/src/ground.rs`). The first launch after a choice made elsewhere can still
be the wrong one, once. Held by `ground::tests`, which reads the two colours
from the console's document, and on a Mac by `--smoke-load`.
The desktop speed bench (`what: memory`) also reopens the window on a Mac and
fails on a dark frame (`bench/window-reopened.mjs`).

### The page's script is committed

The bridge script is bundled from TypeScript into `app/src/preload.generated.js`
and compiled in. `cargo build` then needs no Node, and CI rebuilds it and fails
on a difference.

### Its data folder is its own

`lc.context.desktop`, not the Electron app's `@context/desktop`. Both apps are
installed on some machines while this one is tested, and two processes writing
one outbox would lose meetings. What the Electron app left is imported once.
One copy runs per folder, and a second launch hands over its link and ends.

### The app ends without the C library's exit handlers

`std::process::exit` runs every exit handler while the other threads still work.
AWS-LC, the crypto library under every request the app makes, has one that
closes its random numbers for good. A thread that first asks for a random number
after that locks its own state, asks for the same lock again, and the library
aborts. On 2026-12-25 one test of 0.2.21 and one start in 80 of 0.2.23 ended
that way, both on the Intel app under Rosetta. The race is in every build, and a
person who hit it would have read "Context quit unexpectedly". Everything that
has to be kept is written before that point, so nothing was lost.

So the last step is `leave::now`, which is `_exit`: after `RunEvent::Exit` has
closed the recording, saved and swapped in an update, and after Tauri's own
cleanup. Going back to `std::process::exit`, or letting `App::run` end the
process, brings the abort back. Held by `leave::tests::no_exit_handler_runs`, and
for a real Quit on a Mac by `packaging/quit-mac.sh`.
