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
the data is `{v: 1, type, id}` with a type it lists (`size`, `beat`; part 3b
adds pinned comments as one more type). A size is clamped and never moves
the reader's scroll position; the frame keeps its last known height. No
heartbeat for a few seconds swaps the frame for "This mock stopped
responding".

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
fence), `apps/mcp/test/fileKinds.test.mjs` (a mock takes no override).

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
