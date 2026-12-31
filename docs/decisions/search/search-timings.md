# Search — how long it takes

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
and never adds them together; an older app build writes both a `screen` row and
an `app` or `page` row for one search.

**A timing must never be how a search fails.** Every write is behind the
answer and swallowed on failure: the control plane catches its own mutation,
and the device fires and forgets. The device's number is clamped, not trusted, and only
a member of the workspace may report one. The gateway's Analytics Engine point
(below) is a local synchronous write inside a catch.

**Cloudflare grouped timing-only reports by workspace** (SUPA-93, 2026-12-30,
retired 2026-12-31). The workspace's usage object held up to ten reports in
memory for up to eight seconds and sent one dashboard request. The dashboard
still got one row per timing, stamped at receipt, so counts and percentiles
retained each measurement, and a failed request lost its burst and was never
replayed. Searches with a searcher or hits went directly to the dashboard
because an open in another workspace could arrive before a delayed timing. The
batch was removed with `/gateway/search-timing`; `apps/convex/__tests__/searchTimings.test.ts`
covers the control plane's remaining rows.

**Kept 30 days**, swept hourly, and deleted with the workspace.

**The gateway's timing now goes to Analytics Engine (SUPA-93, 2026-12-31).**
The gateway no longer posts to `/gateway/search-timing` or `/gateway/search-open`
on Convex. Each workspace a search it answers searches writes one `search` point
to the call counts' Analytics Engine dataset (`context_calls`;
`observability/callCounts.js`): the workspace id, the surface, which index
answered, who searched (`ai`, `tex` or blank for the app), the refresh outcome
and its listing counts. No query, path, title, snippet, searcher MAC or hit MAC
crosses, and the write is synchronous with no subrequest. The gateway trace line
(`search/trace.js`) stays the detailed log. `searchTimings` gets no new gateway
rows: the `ai` view (surface `ai`) and the `app` view (surfaces `app` and
`page`, including the gateway's `/app/search` rows) both stop receiving them.
The remaining `screen` rows come from the device; at this head no in-repo app
code writes `searchTimings` (`filesFns/search.ts` and the `reportScreen`,
`reportOpen` and `reportAgain` mutations have no caller outside tests and
`searchOpenReport.ts`), so every admin view drains as the 30-day retention
sweeps run. Only older app builds still in the wild can add rows. The Convex
routes stay temporarily for older gateways during deploy until a follow-up
removes them.

What reversing it costs: search speed goes back to being guessed at. The test
that fails is `apps/convex/__tests__/searchTimings.test.ts`, and on the gateway
side the search-timing and Analytics Engine point checks in
`apps/mcp/test/searchTelemetry.test.mjs`.

### Which result was opened, keyed so the control plane cannot read it back

_The gateway's keyed actor/hit pairing was retired on 2026-12-31 (SUPA-93): the
gateway's search timing moved to Analytics Engine without any searcher or hit
identifier, and `reportOpenedNote` no longer posts `/gateway/search-open`. The
record below stays for the reasoning and for the app's on-device pairing while
it remains._

Decided 2026-11-14, when the owner asked the staff console's Search page to show
how often a search finds something, which result people open, and what they do
when they open nothing.

**One counted row per search, marked with who searched** (`who`: `app`, `ai`
or `tex`), with the 1-based place of the first result opened (`opened`) and
whether the same searcher searched again within 60 s with nothing opened
(`again`). Every other row stays timing only. Still never the query, a path, a
title or a snippet.

**The app pairs on the device.** The app's search answer comes back with its
row id, and the device reports the open or the next search against that id
(`apps/mobile/features/console/files/searchOpenReport.ts`). No person id
crosses. When the next query only extends or trims the last one (the person was
still typing), the device compares the two queries itself and the earlier row
leaves the counts (`reportAgain` with `refined`), so keystrokes are not counted
as searches nobody opened.

**The gateway sent only keyed MACs, under a key the control plane could not
derive** (retired 2026-12-31, SUPA-93; this paragraph is history now — the
gateway posts no actor or hit). An AI client's or Tex's search carried the searcher (`actor`) and its
hits as HMAC-SHA-256 under a key derived from a root that only the gateway
held. `GATEWAY_SECRET` cannot be that root, because Convex held it as the
bearer it checks. The root is 32 random bytes that one Durable Object in the
gateway's account makes the first time it is asked and then keeps
(`apps/mcp/src/search/qualityKeyObject.js`, binding `SEARCH_QUALITY_KEY`). So
nobody adds a secret, and Convex never reaches it. Losing the object just
rotates the key: pairing fields expire after 15 minutes anyway. That root still
keys the Context usage source's person ids (`usage/person.js`). Without the
binding (a self-host on the free tier), the gateway sends timing only, never an
unkeyed hash.

**An open in another context is reported in both places it could have been
searched**: against that context by its plain path, and against the caller's
own context by `@name/path`, the key a search across every context gives it
(`apps/mcp/src/tools/session.js`). The gateway's open reports were retired with
the pairing on 2026-12-31.

What reversing it costs: an unkeyed hash of a grant id or a path can be
reversed by anyone who reads the log, and counting keystrokes makes "gave up"
read high. The tests that fail are `apps/mcp/test/searchTelemetry.test.mjs`,
`apps/convex/__tests__/searchOpen.test.ts` and
`apps/mobile/__tests__/searchOpenReport.test.ts`.
