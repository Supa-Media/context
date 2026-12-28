# Read-only `execute`: one short script for several reads (SUPA-501)

## What it is

`execute { code }` runs one short, confined script that calls the read-only Context tools in any order:
`tools.orient({...})`, `tools.search({...})`, `tools.fetch({...})`, `tools.read_note({...})` and
`tools.read_notes({...})`. Each returns that tool's text or throws on an error. It is the seventh MCP tool, not a
ChatGPT connector operation: ChatGPT's frozen contract still lists its own operations, and the six write/read
actions in `apps/mcp/src/tools/v2/actions.js` stay the way a new capability is named.

It ships **on for everyone by default** behind the feature flag `mcp.readonly-execute` (`defaultOn: true`, added
2026-12-28, expires 2027-01-04). Setting the flag to `off` in the console removes `execute` from `tools/list` and
refuses calls with `execute is turned off; call orient, search, fetch, read_note or read_notes directly.` The flag
is cleaned up within seven days: deleted if the live read passes, or the tool removed if it rolls back.

## Why not JavaScript in a sandbox

The gateway Worker has no host JavaScript execution it can confine cheaply or deterministically. `execute` instead
has a hand-written lexer, recursive-descent parser and AST interpreter in `apps/mcp/src/tools/execute/` with no
`eval`, `new Function`, `import`, `require`, regex or host globals. The language is a bounded subset: `const`/`let`,
`if`, `for`/`for...of`/`while`, functions and arrows, arrays/objects, a few string/array/Math/JSON helpers,
`Promise.all`, and `return`. Prototype, constructor and `__` property names are refused. Member access is an
allow-list over values the script made.

Limits per call: 8 KB code, 32 tool calls, 16 KB output (cut at a UTF-8 boundary with a marker), 1 second wall time,
128 loop iterations, 20,000 expression/statement steps, call nesting depth 24, and bounded values (strings at most
1,000,000 characters, arrays at most 100,000 items, JSON at most 200,000 nodes; methods check the size before they
allocate). Output is the return value as a string (or JSON); `console.log` lines are returned only when there is no
return value. On timeout or abort the runtime stops at the next step and aborts in-flight inner calls through an
`AbortSignal`; an aborted call records no read receipt, activity or search open.

## Authority stays where it was

Every inner call goes back through `callToolForSession` in the same session and routed context, so routing,
argument validation, privacy, permission checks and tool audit apply to each call. `execute` can only name the
five read-only tools; it cannot call `write`, `manage`, `send`, `execute` itself or any other tool. A tool error
becomes the script's error and is returned as `execute: ...`.

## Checks

`apps/mcp/test/execute.test.mjs` covers the language, limits, error paths, method allow-lists and output cap;
`apps/mcp/test/v2Actions.test.mjs` covers the flag-off listing/refusal and the read-only/writing v2 lists;
`scripts/tex-tool-catalog.mjs` keeps the gateway's tool catalog snapshot current.
