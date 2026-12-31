# Search — how long it takes

### The gateway no longer reports timing or opens to the control plane (SUPA-93, 2026-12-31)

Decided by the SUPA-93 owner as the next step off Convex. The gateway Worker stopped posting
`/gateway/search-timing` and `/gateway/search-open`. A search through the gateway (AI clients, Tex, and
the console's app search route) writes no `ai` row and no gateway `app` row, and a note read through the
gateway reports no open. The Worker's own JSON trace line (`search/trace.js`) and the per-call usage
counters (`usageReporting.test.mjs`) are unchanged.

What still writes `searchTimings`: the app device's `reportScreen`/`reportOpen`/`reportAgain` rows and
the control plane's own console `app` and `page` search rows. Rows already written stay until their
30-day retention, then the existing sweep deletes them. The Convex routes and mutations remain so an
older gateway can still call them during a rolling deploy; they record nothing once the gateway is
current. The `SEARCH_QUALITY_KEY` object stays because the Context usage source's person ids derive
under it (`usage/person.js`).

What reversing it costs: gateway search latency and open quality disappear from the admin console's
Search tab for the `ai` surface and the gateway `app` route. Restoring it means reverting this change.
The tests that fail if gateway reporting returns are the no-telemetry checks in
`apps/mcp/test/usageReporting.test.mjs` and `apps/mcp/test/searchQuality.test.mjs`.

### Every search is timed, and the time is all that is kept

Decided 2026-10-07, when the owner asked to "make sure that we are able to
track the average search latency". Until then nothing measured it: the gateway
logged a trace line per search (`apps/mcp/src/search/trace.js`) that nothing
aggregated, and the console's search logged nothing at all. So every claim
about search speed was a reading of the code.

**One row per search, in `searchTimings`** (`apps/convex/functions/searchTimings.ts`):
the workspace, where the search was asked from, which index answered (`fast`,
`index`, `scan`, `none`, `failed`), whether anything came back, and a number of
milliseconds. Never the query, a path, a title, a snippet or a count of what
the workspace holds. A search is the clearest record there is of what somebody
is looking for in their own notes, and that is theirs. The validators pin the
shape, and the tests assert the exact field set of every row they write, so a
new field is caught by the shape rather than by someone remembering to look.

**Four surfaces, because "how long did search take" has more than one honest
answer.** `screen` is what a person waited in the app, timed on their device
from asking to the answer arriving (the 250 ms typing debounce is not in it).
`app` and `page` are the same searches timed in the control plane, so the gap
between the two is the network and Convex's own scheduling. `ai` is an AI
client's search timed in the gateway, where the clock only moves on I/O (see
the header of `trace.js`), which for a search is nearly all of it. The admin
console's Search tab shows `screen`, `app` (with `page`) and `ai` side by side
and never adds them together, because one app search writes two rows.

**A timing must never be how a search fails.** Every write is behind the
answer and swallowed on failure: the gateway defers it (and sends nothing on a
host that cannot defer), the control plane catches its own mutation, and the
device fires and forgets. The device's number is clamped, not trusted, and only
a member of the workspace may report one.

**Cloudflare grouped timing-only reports by workspace** (SUPA-93, 2026-12-30;
removed 2026-12-31). The workspace's usage object held up to ten reports in
memory for up to eight seconds and sent one dashboard request. That path, its
`searchBatch.test.mjs` coverage and the gateway's posts to
`/gateway/search-timing` went with the gateway reporting above. The Convex
routes and their dashboard behaviour are still covered by
`apps/convex/__tests__/searchTimings.test.ts`.

**Kept 30 days**, swept hourly, and deleted with the workspace.

What reversing it costs: search speed goes back to being guessed at. The test
that fails is `apps/convex/__tests__/searchTimings.test.ts`, and on the gateway
side the search-timing checks in `apps/mcp/test/usageReporting.test.mjs`.

### Which result was opened, keyed so the control plane cannot read it back

Decided 2026-11-14, when the owner asked the staff console's Search page to show
how often a search finds something, which result people open, and what they do
when they open nothing.

**One counted row per search, marked with who searched** (`who`: `app`, `ai`
or `tex`), with the 1-based place of the first result opened (`opened`) and
whether the same searcher searched again within 60 s with nothing opened
(`again`). Every other row stays timing only. Still never the query, a path, a
title or a snippet. The gateway's keyed MACs (`ai`/`tex` rows and opens) were
removed on 2026-12-31; only the app device's own row-id pairing remains.

**The app pairs on the device.** The app's search answer comes back with its
row id, and the device reports the open or the next search against that id
(`apps/mobile/features/console/files/searchOpenReport.ts`). No person id
crosses. When the next query only extends or trims the last one (the person was
still typing), the device compares the two queries itself and the earlier row
leaves the counts (`reportAgain` with `refined`), so keystrokes are not counted
as searches nobody opened.

**The gateway sent only keyed MACs, under a key the control plane cannot
derive (removed 2026-12-31).** An AI client's or Tex's search carried the
searcher (`actor`) and its hits as HMAC-SHA-256 under a key derived from a root
that only the gateway holds. `GATEWAY_SECRET` cannot be that root, because Convex holds it as the
bearer it checks. The root is 32 random bytes that one Durable Object in the
gateway's account makes the first time it is asked and then keeps
(`apps/mcp/src/search/qualityKeyObject.js`, binding `SEARCH_QUALITY_KEY`). So
nobody adds a secret, and Convex never reaches it. Losing the object just
rotates the key: pairing fields expire after 15 minutes anyway. Without the
binding (a self-host on the free tier), the gateway sent timing only, never an
unkeyed hash.

**An open in another context was reported in both places it could have been
searched**: against that context by its plain path, and against the caller's
own context by `@name/path`, the key a search across every context gives it
(`apps/mcp/src/tools/session.js`).

What reversing it costs: an unkeyed hash of a grant id or a path can be
reversed by anyone who reads the log, and counting keystrokes makes "gave up"
read high. The tests that fail are `apps/mcp/test/searchQuality.test.mjs`,
`apps/convex/__tests__/searchOpen.test.ts` and
`apps/mobile/__tests__/searchOpenReport.test.ts`.
