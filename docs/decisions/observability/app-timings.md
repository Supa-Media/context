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
| `wait`: `mail-shown`, `mail-saved` | a message sent in Agent Mail | the press on Send, the message in its thread; the server having it |
| `call` | every request to the gateway: note reads and saves, mail and each thing done on it, search, trees | sent, the answer starting to arrive |
| `convex` | every mutation and action | sent, answered |

Each says how it ended: `ok`, `failed`, `stopped` (the app gave up waiting, or nothing came in a minute) or `left` (the
person went elsewhere first). A page also carries `gap`, from its first part arriving to its last: how far out of step
it loaded.

- **No screen says anything about timing.** Calls are timed where all of them pass, the page's `fetch` and the Convex
  client. Pages and loading states are read off the page itself: a screen that waits already marks itself busy for a
  screen reader (`features/observability/timing/`). A new screen is timed without anybody remembering to. The iPhone
  and Android apps are the exception, below.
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

## The iPhone and Android apps

Until 2026-12-25 only their calls were timed, because there is no page to read there. Seyi, that day: "the mobile app in
particular does not feel snappy". So a page is timed there too: from the press to its first drawing, or to its last
loading state going. The shared loading states (`Loading`, `NoteLoading`, the phone's Inbox and Notes, a folder) say
they are on screen through `timing/busy.ts`. A press is heard on a view round the whole app, and a scroll is not one.

**The first page** is timed from when the app's code starts to the page the launch ends on. `/` only sends people on, as does
`/console`, once it knows the workspace. They and the gate that waits for sign-in (`RootScreen`, `app/(app)/_layout.tsx`)
say they are waiting, and an address that changes during a launch with nothing pressed is taken as the app sending the
person on. So a slow sign-in and a slow list of workspaces are in
the number. One that takes over a minute counts as given up on. The time before the code starts isn't visible from here.

**What that misses:** a screen that waits without one of those reads as drawn at once. Such a screen should use
`Loading`. Context in a phone's browser is still timed as a page, as `web-phone`.

## Reading it

Actions → App load times prints every name, slowest first, for the last 1 to 168 hours (`scripts/app-timings.mjs`),
with where it ran: a computer's browser, a phone's browser, the desktop app, the iPhone app or the Android app.

A page's time is known to a tenth of a second. A page that goes blank for over 1.5 seconds, without marking itself busy,
reads as loaded when the blank began: that screen should mark itself busy, which a screen reader needs as well.

## What a simplification would cost

Timing each screen by hand misses the one nobody thought of. Logging only answered calls hides the slowest, which are
the ones the app gave up on. Sending an address in place of a name would put note titles in a dataset kept for months.
Tests: `apps/mobile/__tests__/appTimings.test.ts`, `apps/mcp/test/appTimings.test.mjs`, `scripts/app-timings.test.mjs`.

## Hourly performance (SUPA-524)

The existing hourly usage source opts in when the owners-only performance.csv is present. It reads three complete UTC hours of app timings from Analytics Engine. The oldest supplies a baseline. The two newer hours overlap the next import by one hour. A row is identified by hour, action and platform. The all-platform rows are recomputed from observations. Never add them to the platform rows.

The samples column counts observations. The n, hits, frozen and failed columns use sampling weights. The p50 and p95 columns report nearest-rank successful durations in milliseconds. A failed or stopped attempt misses the target. Leaving early is excluded. Empty hours have no reading. A partial read leaves the previous rows and reports the problem. The optional report is checked owners only by both audiences before its export and again before writing, including when its path is missing; an unsafe path withholds only the report and is reported separately while the core usage sheets still run.

Tap measures the next frame callback. Reopen measures repeated content paths among the last 64 in the workspace. Opening a pane without a route change can escape measurement. Blank checks run while the web or desktop route remains mounted after 1.5 seconds. They check for the presence of text nodes or controls inside the route. No text, paths or fingerprints are sent. An app crash or a blank inside a functioning pane needs separate crash or visual testing.

Release rows flag a new p95 threshold miss across consecutive hours with different single gateway versions and 20 successful samples per comparable action and platform in each hour. The gateway version is recorded on receipt and never exported. This cannot tell which client build caused a change. Leave blank and release rows out of the primary within-target rate.
