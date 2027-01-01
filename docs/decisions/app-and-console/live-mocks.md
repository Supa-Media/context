# App and console — live mocks

## A live mock runs on a workers.dev sandbox, handed its page by postMessage (2026-12-03)

Part 3a of the doc-collaboration project (signed off; the security calls were
reviewed and accepted). A note can carry a clickable page: an inline
```` ```html-preview ```` fence of at most 50 KB, or `![[name.html]]` naming a
`.html` file beside the note. A plain ```` ```html ```` fence stays quoted
code, so a note that shows markup never starts running it (dispatcher,
2026-12-03, keeping the rule `livePreview/htmlPreview.ts` states).

### Where it runs

Every mock runs in an iframe on `context-embed` (`infra/embed-sandbox`), a
Worker on the account's free `*.workers.dev` address, **never** on
`context.lc`. The iframe is `sandbox="allow-scripts"` and nothing else: never
`allow-same-origin`, `allow-top-navigation` or `allow-popups`. The Worker's
response carries the same sandbox in its CSP, so the document has an opaque
origin however it is opened, with
`default-src 'none'; script-src 'unsafe-inline' <self>; style-src
'unsafe-inline' <self>; font-src <self>; img-src data: blob:; connect-src
'none'; form-action 'none'; base-uri 'none'`, where `<self>` is the Worker's
own origin named exactly (for the look kit, below; a sandboxed document's own
origin is opaque, so `'self'` is not relied on), and `frame-ancestors` naming
only the app's origins (production: `context.lc`; staging: staging, every
`*.preview.context.lc`, `localhost`). No cookie, no storage, no binding, no
secret: offline only in this version.

### How the page gets there

The Worker serves one fixed shell. The app frames it, waits for its `ready`,
and posts the mock's HTML once; the shell accepts it only from its parent,
from an allowed origin, in the schema, and writes it into itself with
`document.write`. That keeps the Worker's origin and headers in force for the
mock: a `srcdoc` frame would take the app's policy instead, and a `<meta>` CSP
cannot carry `frame-ancestors` or `sandbox`.

The brief allowed a short-lived capability link for a private file. The
simpler safe design is no link at all: the app reads `name.html` the way it
reads any note it may open (the session stays in the app), and hands the bytes
to the frame like an inline fence. Nothing in the frame is a bearer of
anything, so there is nothing to expire, scope or leak. A link earns its place
only if a client ever has to load a mock by URL (the phone's web view, where
the frame's ancestor has no origin `frame-ancestors` can name); that is a
follow-up, not this.

### What the parent trusts

Nothing the frame says. Once the mock is written, the shell's script is the
mock's to replace, so the app checks every message: `event.source` is that
frame's window, `event.origin` is `"null"` (the sandbox's opaque origin), and
the data is `{v: 1, type, id}` with a type it lists (`size`, `beat`; pinned
comments added none, below). A size is clamped and never moves
the reader's scroll position; the frame keeps its last known height. No
heartbeat for a few seconds swaps the frame for "This mock stopped
responding".

### Pinned comments (part 3b, 2026-12-03)

A comment can be pinned to a spot on a mock. Comment mode (the header's
Comment button, `C` from the mock, `Esc` to stop) lays a layer over the frame,
**outside** it: a click there drops a pin and never reaches the mock, and
nothing new is sent into the sandbox, so the frame's rules above are
untouched. With comment mode off the layer is not drawn, so the mock is fully
usable and the pins are hidden; the numbered list under the frame stays.

A pin is an ordinary thread in the note's `comments` block with no anchor in
the text and one more line under its header
(`packages/shared/src/mockPins.cjs`):
`@ pin "checkout.html" 0.4120 0.3180 9f2c1a7b`: the mock as the note embeds
it (`name.html`, or `inline:N` for the Nth `html-preview` block), where on the
frame as fractions, and a hash of the mock's HTML when the pin was made. The
comments parser skips a line it does not know and keeps the thread, so every
reader that predates pins, Tex's copy included, still reads a pin as a thread
on the words "checkout.html", and replies, resolves, deletes and the
@mention pings work on it unchanged. A header with an extra field would not
parse there, and that parser would credit the pin's comments to the thread
above it; that is why the comments parser was not changed. The margin draws
only anchored threads, so a pin is listed under its mock, not in the margin.

When the mock's HTML no longer hashes to a pin's, the pin is drawn amber with
"Mock changed". The thumbnail beside it is a sketch of where the pin was
dropped, not a picture of the old page: a cross-origin frame cannot be
photographed from outside, a still the frame drew of itself would be the
mock's word for what it looked like, and keeping one per pin needs a file
per pin beside the note. A real still is a follow-up.

Agents pin with `write { action: "comment", args: { action: "add", pin:
{ embed, x, y }, text } }`. The gateway computes the hash from the mock as that
connection reads it, so a pin always records the page it was made on; a mock
it may not open and a missing one are refused in the same words. `read_note`
lists each open pin under its mock's stub, and says "mock changed since" only
for a mock that reader read.

### Full screen (Dev, 2026-12-03)

Revised on 2026-12-04 (the section below): full screen now covers the whole
window from the browser's top layer, and the device decides the frame's
layout; what follows is the part that still holds.

The icon-only button right of Comment opens the mock over the note
(`mockFrame/fullscreen.ts`). **The frame is never moved**, because moving an iframe in the DOM
reloads it, losing whatever the reader had clicked to and starting the
sandbox handshake again. The mock's own box is restyled to a fixed layer
instead, so the frame, its `sandbox`, its `src` and every check on its
messages are the ones it had inline. The box's place in the note is held at
its height while it is out, and the scroller's position is put back on close.
The pins' list follows Comment mode, with no panel toggle: hidden while
Comment is off, a 300px side panel on a desktop and a bottom sheet on a phone
while it is on. Esc turns Comment off first and closes on the next press;
Close and the backdrop always close, keeping Comment mode as it was. Only the
list (which holds no frame) moves into the box. Reversing "never moved" fails
`apps/mobile/__tests__/livePreview/mockFullscreen.test.ts` ("the same frame,
never moved"). `position: fixed` is relative to the viewport only while no
ancestor has a transform, filter or `contain`; that is why the box is also
lifted into the top layer, which no ancestor can trap (below).

### Size, and what an agent reads

An inline mock over 50 KB is refused at save, through `write_note`, the app's
save in the gateway and the control plane's save, in one sentence naming the
fix: move it to `name.html` and embed it with `![[name.html]]`. `.html` is a
text kind of its own (`mock`, [file-kinds](../file-kinds.md)), so that file is
written and read with the ordinary note tools; it takes its folder's
visibility and never an override line of its own, since the privacy parsers
match only `.md` and `.csv`.

`read_note` puts one header line per mock: its name, size, title and visible
text, never its script or styles. A file embed is read for that line only
when the reader may open it; one they may not and one that is not there read
the same, `embed not read: name`, and cost the same lookup. The whole file is
the answer to `read_note` on it. An inline fence stays in the body, since it
is the note's own text and a client that edits and writes back must keep it.

### What a simplification would cost

- Running mocks on a `context.lc` route, or adding `allow-same-origin`: the
  mock shares a site (or an origin) with the signed-in app.
- `srcdoc` instead of the Worker: the app's CSP, not ours, and no
  `frame-ancestors`.
- Dropping `connect-src 'none'`: a mock in a note someone emailed you is a
  read receipt.
- Counting an unclosed fence as a mock: typing the opening line swallows the
  rest of the note.

**The tests that fail:** `infra/embed-sandbox/test/worker.test.mjs` (the
headers, the frame-ancestors list, the shell's origin and schema checks, the
kit's files and that its script reads and sends nothing),
`apps/mcp/test/liveMocks.test.mjs` (the 50 KB refusal through MCP and the
app's save, the stubs, a private embed never quoted or fetched, an unclosed
fence), `apps/mcp/test/fileKinds.test.mjs` (a mock takes no override),
`apps/mcp/test/mockPins.test.mjs` (the pin format, older readers, the
gateway's hash, a held-back mock) and
`apps/mobile/__tests__/livePreview/mockPins.test.ts` (the overlay keeps
clicks from the mock only in comment mode, row and pin highlight, Mock
changed, a pin written into the note without reloading the frame).

### Known limits

The page's own frame rule keeps a mock's frame on the sandbox's address (below).
The app also treats any load after the page the shell writes (the shell's own
load, then the one `document.close` fires) as the mock leaving, and swaps it
for the placeholder. The sandbox's policy covers loads and connections made by
the page; it is not a promise that a running script can signal nobody.
A mock that spins (`for (;;) {}`) is caught by the watchdog only where the
browser runs the frame in a process of its own, as desktop Chrome does for a
cross-site frame. Where it does not (Safari, and Chrome when it is short of
memory), the spin blocks the app's page too, until the browser offers to stop
it; the note itself is never at risk, since nothing is saved from a frame.
The app's live typing (shared editing) is not a save and is not refused; the
editor draws an oversized fence as code, and its next whole save is refused.
The phone's editor (a web view with no origin to name in `frame-ancestors`)
and pull-request previews (whose build names no sandbox yet) draw a fence as
the still, script-free preview it always was.

## The page names what it may frame (2026-12-24)

Every deployed web export has a `frame-src` rule in its page, written after the
export by `scripts/web-frame-policy.mjs`: the app's own pages, sign-in's check,
the page runtime on the sites domain (that path only), Spotify's player on a site
([spotify-player.md](../websites/spotify-player.md)), an Instagram post on one
([instagram-posts.md](../websites/instagram-posts.md)), the live-mock sandbox the build names, and a preview's separate HTML block address
(`EXPO_PUBLIC_HTML_BLOCK_ORIGIN`, [html-blocks.md](./html-blocks.md)). No other page loads in a frame, whether the app or the page
inside it asks. Until now the list was only in the router's report-only policy.

It is a `<meta>` in the page and not the router's header, because the sandbox's
address is read from Cloudflare at build time and used by that build: one job
writes both, so they cannot disagree, and an offline copy carries the rule. A
browser reports a `<meta>` rule's refusals nowhere; the router's report-only
list stays, and reports the sandbox as before.

**A new frame needs a line in `FRAME_SOURCES`**, or it stays blank. The cost of
taking the rule out, or of widening it to `*.workers.dev`, is that anybody's
address can be shown in a note under our own header.
**The tests that fail:** `scripts/web-frame-policy.test.mjs` (the exact list,
each workflow's step) and `apps/mobile/e2e/webkit/mockFramePolicy.spec.ts` (a
real engine, with a control). The browser fixture is built with the rule, so
the drawing, diagram and plugin specs run under it.

## A received note's mocks are drawn still (2026-12-24)

A note marked as holding outside words (`trust: untrusted` in its front matter,
or the marker that captured email, synced mail and chat, and calendar days put
around them, which is all the folder's side panel sees), and a note holding a
form's answers, draws an
`html-preview` fence and a `![[name.html]]` line as the still, script-free
preview, whatever the build provides (`mockFrame/received.ts`). Nobody in the
workspace wrote it, so opening it runs nothing, and drawing it contacts nobody
([the still preview's markup](./diagrams-recent-and-sharing.md)). Taking both marks out by hand,
or copying the fence into a note of your own, makes it an ordinary mock, which
starts still with Run.
**The tests that fail:** `apps/mobile/__tests__/livePreview/receivedMocks.test.ts`.

## A mock runs only when the reader presses Run (2026-12-24)

Product decision (Steve Jobs, 2026-12-24): every mock starts still, the ones
already in notes included, and runs only after the reader presses **Run**,
beside "Once it runs, this mock can send out what's in it and anything you
type. It may look blank until you run it." A received note's mocks have no Run (above).

At rest the mock is the same page in the frame that allows nothing
(`sandbox=""`, `previewDocument`), on its device, with the switch, Comment and
Full screen working. It takes no click and no focus. The sandbox Worker is not
asked for anything until the press, which then hands it the page the reader was
looking at, not a newer copy of the file.

**A press is not remembered.** A mock drawn again (scrolled far away and back,
edited, the note reopened) and one brought back by Reload start still. Keeping
the choice would need a rule for when the page counts as the same one.

**The cost:** a page its own script draws, the look kit's included, is blank
until Run, which is why every still mock says it may be. Running a mock to draw its first picture would be running it.

**The tests that fail:** `mockRun.test.ts` (which frame is made, and when) and
`apps/mobile/e2e/webkit/mockRun.spec.ts` (a real engine: nothing ran and
nothing was asked for before the press).

## Mocks look like the app, at device sizes, and full screen covers the window (2026-12-04)

Asked for by the owner (Seyi, 2026-12-04) from screenshots of context.lc: a
mock was the note's width at an arbitrary height, the example mocks were
hand-styled light pages that looked nothing like the dark app, and full
screen was broken (the right rail, the + button and the status bar drew over
it, its right edge was cut off under the rail, and the page stopped halfway
down with white below).

### The look kit

Every mock is written into the sandbox with Context's own design system
ahead of it: `/kit/context-ui.css` and `/kit/context-ui.js` on the
`context-embed` origin, and its fonts under `/kit/fonts/`. The shell writes
`<html data-theme="dark|light">` (the viewer's app theme; a theme change is
told to a running mock and applied without a reload), then the kit, then the
mock, so a mock's own styles always win. A device mock (below) also gets
`data-cx-ground`: the page is painted in the editor's colours, in the
interface face, and is as tall as its frame (the white-below bug). A `plain`
mock keeps the white ground its charts were drawn on.

The kit is **the app's tokens, extracted programmatically, not its React
components bundled**. `scripts/build-mock-kit.mjs` bundles
`apps/mobile/features/design/tokens/*` with esbuild (`react-native` stubbed to
its web branch), evaluates them, and writes every colour of `darkColors`,
`lightColors` and the phone palettes, the shadows, the pointer and touch type
scales, radii, spacing and font stacks as `--cx-*` variables, with the app's
own `@font-face` rules and woff2 files (Instrument Sans, JetBrains Mono and
Libron's upright faces, latin subsets), into
`infra/embed-sandbox/src/kit.generated.js`. The components
(`infra/embed-sandbox/kit/components.css`, `context-ui.js`) are `.cx-*`
classes and small DOM builders whose sizes are read off the real components'
StyleSheets (Board, BoardCard, FolderRow, Head's ViewSwitch, TaskPanel, Pill,
Card, Button, StatusBar, the rail, the explorer, the + button). Bundling the
real components with react-native-web was not taken: BoardCard alone pulls
in drag, note intent, router and context providers, and the result would put
React and react-native-web (well over 200 KB) in every mock to draw what a
stylesheet draws. Budget, measured: 36.8 KB of CSS (8.2 KB gzipped; not
minified, so the token values stay exactly the app's) and 26.3 KB of script
(8.0 KB gzipped), plus 265 KB of fonts fetched only when a face is used and
7.2 KB of face pictures. `apps/mobile/__tests__/livePreview/mockKit.test.ts`
fails when a token changes without a rebuild (`node scripts/build-mock-kit.mjs`).

The API, `window.ContextUI`:

```js
const { mount, App, Page, NoteHeader, Board, List } = ContextUI;
mount("#app", (state, set) => App({
  main: Page({ children: [
    NoteHeader({ title: "Projects", tabs: { items: ["List", "Board"], value: state.view, onChange: (view) => set({ view }) } }),
    state.view === "Board"
      ? Board({ backlog: { count: 2 }, columns: [{ name: "In progress", cards: [{ id: "a", title: "Launch", owner: "@ada", done: 1, total: 3 }] }] })
      : List({ rows: [{ id: "a", name: "Launch", status: "In progress", owner: "@ada" }] }),
  ] }),
}), { view: "Board" });
```

`h(tag, props, ...children)` builds anything else; `render(target, node)`
draws once; `mount` keeps state and draws again on `set`. Components:
`App`, `Sidebar`, `Rail`, `StatusBar`, `Fab`, `Page`, `NoteHeader`, `Tabs`
(the app's segmented control), `StatStrip`, `List` (a sortable `head`),
`ListRow`, `Board`, `BoardCard`, `Detail`, `Beside`, `StatusDot`,
`StatusPill`, `Priority`, `Face`, `Faces`, `Meter`, `Pill`, `Button`, `Card`
and `icon(name)`; `ContextUI.tokens` holds the palettes. The worked example
is [live-mocks-example.md](./live-mocks-example.md).

**The page, not the window, unless a mock asks** (2026-12-05). A mock sits in
a note that already has the app's chrome round it, so `App({ main })` draws
the page alone, on the note area's ground. `App({ shell: true, sidebar, ... })`
draws the whole window: the top bar, the explorer, the right rail, the status
bar and the + (each `false` to leave out). The Board is as wide as the app's
(`pageMeasures.ts` `boardWidth`: past the 800 column, centred, with the
Backlog box over it); a phone's columns are 264 wide and scroll sideways, as
the app's do, and the switch sits on its own line under the large title.

**Faces are the app's** (2026-12-05). `Face({ handle })` draws a bundled
picture when the kit carries one for that handle (`infra/embed-sandbox/kit/avatars/<handle>.webp`,
64 pixels, served at `/kit/faces/avatars/` from the sandbox's own origin, so
`img-src` names that origin and nothing else). Otherwise it falls back as the
app does: a person is a brush drawing (`faces/defaultFace.ts`) on the ground
`defaultFace.ts`'s hash picks from `DEFAULT_FACE_GROUNDS`, a bot
(`bot: true`) its initial on a tile, nobody a dashed "?". The kit carries no
bot's picture yet: a bot's logo is an upload in its workspace, team content,
and this repository is public, so a picture is added there only once the
workspace that owns the bot chooses to publish it.

### Devices

A mock is drawn on a device (`mockFrame/device.ts`, `stage.ts`): **Desktop**,
a 1440 by 900 viewport scaled to the note's column (16:10), or **Mobile**, a
390 by 844 phone in a bezel, centred and scaled to fit. Inline, a phone's
stage is at most 640 tall and the mock's box hugs the phone (and its header),
centred in the column, so there are no wide gutters either side; full screen
draws it at full size. The frame is always
laid out at the device's own size and scaled with a transform, so it is the
same page at any width, and switching (the Desktop | Mobile control left of
Comment, drawn as the app's segmented control) restyles the frame's box and
never reloads it. The reader's choice is kept for that mock while the note is
open.

The first device is the fence's: ```` ```html-preview mobile ```` or
```` ```html-preview desktop ````, and `![[name.html|mobile]]` for a file
embed. A fence with `height=` and no device word (the meeting summaries'
charts) stays `plain`: the note's width at that height, with no switch. A mock
no longer resizes itself to what its page measures; the shell still sends the
size, and it counts only as a heartbeat. The phone's editor and pull-request
previews keep the still preview.

**On a phone a Desktop mock opens on Mobile** (Urkel, 2026-12-08, Design/UI
defect N-B1, SUPA-187). A window no wider than a phone with its bezel and
margin (`PHONE_READER_MAX`, 446px) would draw the 1440-wide Desktop at about a
quarter of its size, its words some 3px tall: Sayo opened the design notes on
his phone and could read none of their mocks. So there the mock opens on its
own phone layout, and Desktop stays one tap away in the same switch; a reader's
switch is kept as before. Pins made on Desktop show once the reader switches
to Desktop (pins are the device's, below). On a phone the header's controls
keep each word on one line and wrap to a second row when the column cannot
hold them all. Reversing this puts the quarter-size Desktop back on every
phone; `mockFrame.test.ts` ("on a phone a Desktop mock opens on Mobile") fails.

### Full screen covers the window

Full screen lays the same box over the whole window (`100vw` by `100dvh`, no
inset) and lifts it into the browser's **top layer** with
`popover="manual"` and `showPopover()`. The top layer paints above every
stacking context on the page, so the rail, the + button and the status bar
are under it, and no ancestor's overflow can clip it. The brief asked for a
portal to `document.body`; moving an iframe in the DOM reloads it (losing
where the reader was and restarting the handshake), and the top layer gives
the same result without moving anything. A browser without popovers keeps the
fixed box at the highest z-index. Desktop fills the window under the bar edge
to edge: 1440 wide scaled to the window's width and as tall as the window
then allows. Mobile is the phone, never larger than life, centred on the dark
well. The switch, Comment, Esc and Close work as they do inline.

### Pins are the device's

A pin is a fraction of the device's viewport, so it lands on the same spot
inline and full screen. While pinning on Desktop full screen, the frame is
exactly 1440 by 900 (as large as fits, centred) so the fraction is exact.
A pin records the device it was made on and shows only there: the pin line
ends ` mobile` for a phone pin, and a desktop pin's line is written exactly as
before, so every pin made before devices is a desktop pin and every earlier
reader parses a desktop pin unchanged (one that meets `mobile` keeps the
thread as an ordinary one). Agents pass `pin.viewport` (`desktop` or
`mobile`); `read_note` says `on mobile` for a phone pin.

### What a simplification would cost

- Moving the box to `document.body` for full screen: the frame reloads.
- Dropping the top layer: the app's chrome draws over the mock again.
- Laying the frame out at the column's width instead of the device's: the
  same mock is a different page at every note width, and pins drift.
- `'self'` instead of the named origin in the CSP: the kit does not load
  where the browser matches `'self'` against the sandbox's opaque origin.
- Hand-copying token values into the kit: they drift from the app.
- Drawing the shell by default: a mock in a note shows the app's chrome
  inside the app's chrome.
- Initials, or a hash of the kit's own, for a face: a person's face in a mock
  is not the face the app gives them.

**The tests that fail:** `mockKit.test.ts` (the kit is the tokens),
`mockFrame.test.ts` (devices, the switch never reloading, the theme, `plain`),
`mockFullscreen.test.ts` (fills the window, exact while pinning, the phone,
the top layer), `mockPins.test.ts` (a pin shows on its device and records
it), `apps/mcp/test/mockPins.test.mjs` (the line format and `pin.viewport`),
`infra/embed-sandbox/test/worker.test.mjs` (the kit's routes and CSP).

### Known limits

The browser suite (`e2e/webkit`) builds its fixture with no sandbox, and its
fixture note is the attacker-written one the still preview is proven
against, so the top layer's coverage (a point on the rail, the + and the
status bar hits the mock) was measured in Chromium against the real widget
and Worker locally, not in CI. On 2026-12-05 the same was measured in the
real app: the e2e fixture build exported with `EXPO_PUBLIC_EMBED_SANDBOX_ORIGIN`
naming a local `wrangler dev` of the Worker, the example fence typed into a
note, and the fixture's real Projects board laid beside the kit's at 1440 by
900 and 390 by 844 (a local script, not a spec). A pin does not follow the mock's own scroll.
