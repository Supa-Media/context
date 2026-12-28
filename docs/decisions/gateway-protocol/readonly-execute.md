# Read-only `execute`: one short script for several reads (SUPA-501)

## What it is

`execute { code }` runs one short, confined script that calls the read-only Context tools in any order:
`tools.orient({...})`, `tools.search({...})`, `tools.fetch({...})`, `tools.read_note({...})` and
`tools.read_notes({...})`. Each returns that tool's text or throws on an error. Inside `execute` the stateful forms
are refused: `orient` with `check`, `for`, `wait`, `cursor`, `work` or `block` (a check-in or long-poll write) and
`read_note`/`fetch` with `mail` (which advances the mailbox read mark), plus the marker-writing helpers (`render_page`,
`search_texts`, `list_texts`, `read_texts`), are called directly, never batched. Inner calls return with their text
alone: no open count, AI-read count, mail read receipt, search timing/quality row, deferred work or stored read marker
is recorded, and concurrent `search` calls inside one script run one after the next so their per-store search state
cannot overlap. It is the seventh MCP tool, not a ChatGPT connector operation: ChatGPT's frozen contract still lists its own operations, and the six write/read
actions in `apps/mcp/src/tools/v2/actions.js` stay the way a new capability is named.

It ships **on for everyone by default** behind the feature flag `mcp.readonly-execute` (`defaultOn: true`, added
2026-12-28, expires 2027-01-04). Setting the flag to `off` in the console removes `execute` from `tools/list` and
refuses calls with `execute is turned off; call orient, search, fetch, read_note or read_notes directly.` The flag
is cleaned up within seven days: deleted if the live read passes, or the tool removed if it rolls back.

**Deploy order.** Deploy the shared flags change and the Convex control plane first, so `flagsFor` starts returning
`mcp.readonly-execute` on a person's default-on session; then deploy the gateway Worker. If the Worker goes first the
tool stays off (fail-closed) until the control plane is deployed. The console `off` row wins on the next call; a
kept session's flag copy can lag by up to 10 s (`/mcp`) or 60 s (Tex door), the existing session cache.

## Why not JavaScript in a sandbox

The gateway Worker has no host JavaScript execution it can confine cheaply or deterministically. `execute` instead
has a hand-written lexer, recursive-descent parser and AST interpreter in `apps/mcp/src/tools/execute/` with no
`eval`, `new Function`, `import`, `require`, regex or host globals. The language is a bounded subset: `const`/`let`,
`if`, `for`/`for...of`/`while`, functions and arrows, arrays/objects, a few string/array/Math/JSON helpers,
`Promise.all`, and `return`. Prototype, constructor and `__` property names are refused. Member access is an
allow-list over values the script made.

Limits per call: 8 KB code, 32 tool calls, 16 KB output (cut at a UTF-8 boundary with a marker), 1 second wall time,
128 loop iterations, 20,000 expression/statement steps, call nesting depth 24, and bounded values (strings at most
1,000,000 characters, arrays at most 100,000 items, JSON at most 200,000 nodes, returned value at most 1,000,000
characters; methods check the size before they allocate, replacement strings are literal, and `then` is refused so
no host async function becomes a thenable). Output is the return value as a string (or JSON); `console.log` lines are
returned only when there is no return value. On timeout or abort the runtime stops at the next check and signals
inner calls with an `AbortSignal`: queued heavy reads are removed immediately, and an inner read returns before any
receipt, activity, search-open or read-mark side effect; a timed-out execute therefore records no stored change even
when its inner read was already running. A storage read already running finishes its in-flight slot.
Successful inner results obtained before a later error or timeout are included in the error text (bounded to 16 KB),
so stored read effects match data the caller received.

**Row accounting (R1).** One `execute` can make at most 32 inner calls from the allow-list. Plain `search` reads up
to 1,400 rows per call, `read_notes` up to 100 notes per call, `fetch`/`read_note` one note each, and `orient` its
usual bounded sections; the same allow-listed tools also carry their existing variants (`search` with `grep` up to
250 notes or with a dated range fanning out per day, `fetch`/`list_notes` listing the tree, `read_sheet` rows and
connected-app reads), each bounded by its own tool limits. The workspace's heavy-read gate still caps concurrent
`search`/`fetch`/`orient`/`read_notes` at 8 per isolate. Worst-case rows in one request are therefore above 5,000,
and in its widest `list_notes`/dated-search variants can exceed that by much more; the reason is deliberate: these
are the same lookups the bot already made in separate model calls (28.1 read-only calls per run on Closer), batched
behind one 1 s wall and 16 KB output cap with no new query or index. The 7-day read measures whether total read-only
calls per run fall; a miss rolls the flag back rather than widening the caps. Inner searches on a workspace without a
search index schedule no index maintenance (defer is a no-op for inner reads), and cross-workspace sibling stores
opened during an inner search carry the same read-only view, so no timing row, index write or read marker lands.

## Authority stays where it was

Every inner call goes back through `callToolForSession` in the same session and routed context, so routing,
argument validation, privacy, permission checks and tool audit apply to each call. `execute` can only name the
five read-only tools; it cannot call `write`, `manage`, `send`, `execute` itself or any other tool. A tool error
becomes the script's error and is returned as `execute: ...`.

## Checks

`apps/mcp/test/execute.test.mjs` covers the language, limits, error paths, method allow-lists and output cap;
`apps/mcp/test/v2Actions.test.mjs` covers the flag-off listing/refusal and the read-only/writing v2 lists;
`scripts/tex-tool-catalog.mjs` keeps the gateway's tool catalog snapshot current.
