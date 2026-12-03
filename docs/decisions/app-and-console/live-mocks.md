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
`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline';
img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'`,
and `frame-ancestors` naming only the app's origins (production: `context.lc`;
staging: staging, every `*.preview.context.lc`, `localhost`). No cookie, no
storage, no binding, no secret: offline only in this version.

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

The icon-only button right of Comment opens the mock over the dimmed note
(`mockFrame/fullscreen.ts`): a card inset 20px on a desktop, the whole screen
on a phone. **The frame is never moved**, because moving an iframe in the DOM
reloads it, losing whatever the reader had clicked to and starting the
sandbox handshake again. The mock's own box is restyled to a fixed layer
instead, so the frame, its `sandbox`, its `src` and every check on its
messages are the ones it had inline. The box's place in the note is held at
its height while it is out, and the scroller's position is put back on close.
The pins' list follows Comment mode, with no panel toggle: hidden while
Comment is off, a 300px side panel on a desktop and a bottom sheet on a phone
while it is on. Pins are fractions of the frame as drawn in the note, so
while Comment is on the frame keeps that size and is scaled up with a
transform to fit; a page laid out again at full width would move what each
pin points at. With Comment off it lays out at full width. Esc turns Comment off first and closes on the next press;
Close and the backdrop always close, keeping Comment mode as it was. Only the
list (which holds no frame) moves into the box. Reversing "never moved" fails
`apps/mobile/__tests__/livePreview/mockFullscreen.test.ts` ("the same frame,
never moved"). `position: fixed` is relative to the viewport only while no
ancestor of the mock has a transform, filter or `contain`; the editor's
scroller has none today, and adding one would trap the overlay in the note.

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
headers, the frame-ancestors list, the shell's origin and schema checks),
`apps/mcp/test/liveMocks.test.mjs` (the 50 KB refusal through MCP and the
app's save, the stubs, a private embed never quoted or fetched, an unclosed
fence), `apps/mcp/test/fileKinds.test.mjs` (a mock takes no override),
`apps/mcp/test/mockPins.test.mjs` (the pin format, older readers, the
gateway's hash, a held-back mock) and
`apps/mobile/__tests__/livePreview/mockPins.test.ts` (the overlay keeps
clicks from the mock only in comment mode, row and pin highlight, Mock
changed, a pin written into the note without reloading the frame).

### Known limits

A mock can still navigate its own frame to another address (no CSP directive
stops a frame's own navigation). It reaches nothing but its own page, so what
it can carry out is what the note already holds, but the navigation itself is
a signal that the note was opened: a read receipt for a note somebody emailed
in. The app treats any load after the page the shell writes (the shell's own
load, then the one `document.close` fires) as the mock leaving and swaps it
for the placeholder, which stops a loop but not the first request.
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
