# The app logs how long everything takes (2026-12-24)

Dev, 2026-12-24: "We need load speeds of everything in context being logged as much as possible. I actually hate latency
and slow loads so much." Until then the app measured one thing, the first frame of a launch (`app.csv`'s `load`), and the
gateway timed itself. Nobody could see a slow page, a panel stuck loading, or a reply the app gave up on: that morning
mail saves took 12 to 31 seconds, the app stopped waiting at 8, and it was found because Dev sent a screenshot.

## What is logged

| kind | what it times | from, to |
| --- | --- | --- |
| `launch` | the first page of a visit | the page being asked for, its last part arriving |
| `open` | every page after it | the press, its last part arriving |
| `wait` | a loading state inside a page: a thread, a panel, a search | the press, the loading state going |
| `call` | every request to the gateway: note reads and saves, mail and each thing done on it, search, trees | sent, the answer starting to arrive |
| `convex` | every mutation and action | sent, answered |

Each says how it ended: `ok`, `failed`, `stopped` (the app gave up waiting, or nothing came in a minute) or `left` (the
person went elsewhere first). A page also carries `gap`, from its first part arriving to its last: how far out of step
it loaded.

- **No screen says anything about timing.** Calls are timed where all of them pass, the page's `fetch` and the Convex
  client. Pages and loading states are read off the page itself: a screen that waits already marks itself busy for a
  screen reader (`features/observability/timing/`). A new screen is timed without anybody remembering to.
- **Written to Analytics Engine** by `POST /app/timings` (`apps/mcp/src/observability/appTimings.js`), as `app` points
  in the call counts' dataset, so nothing new is in Convex. Blobs are `app`, kind, name, end and platform; doubles are
  1, the milliseconds and the gap. The gateway's own `in` points carry the same call name in `blob5`, so a slow call can
  be split into the server's time and the way there. A request that threw is now counted there too.
- **Sent once a minute, and as the page is hidden**, all of it, at most 100 to a request (opening a workspace, a note and
  a folder makes more than that), with a grant the app already holds. It never asks for one: each
  counts against the hour's limit.

## Who and what is left out

- **Only with Crash reports on and only signed in**, the same people `app.csv` counts.
- **Never who, which workspace, or what.** A name is from a fixed list, a route with every value a placeholder, or a
  function's name in our code. The app checks it before it leaves and the gateway checks it again.
- **A wait the app spent out of sight**, which would time the pocket.
- **Pages and loading states in the iPhone and Android apps.** There is no page to read there, so only their calls are
  timed. Context in a phone's browser is timed in full, as `web-phone`.

## Reading it

Actions → App load times prints every name, slowest first, for the last 1 to 168 hours (`scripts/app-timings.mjs`).

A page's time is known to a tenth of a second. A page that goes blank for over 1.5 seconds, without marking itself busy,
reads as loaded when the blank began: that screen should mark itself busy, which a screen reader needs as well.

## What a simplification would cost

Timing each screen by hand misses the one nobody thought of. Logging only answered calls hides the slowest, which are
the ones the app gave up on. Sending an address in place of a name would put note titles in a dataset kept for months.
Tests: `apps/mobile/__tests__/appTimings.test.ts`, `apps/mcp/test/appTimings.test.mjs`, `scripts/app-timings.test.mjs`.
