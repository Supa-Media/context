# Each app's gateway code has its own folder

SUPA-542, 2026-12-30. Dev2 asked for Projects to become an app Context can run
without, and for the tangled code to be sorted once for every app. Until this
date `apps/mcp/src/projects` also held the org chart, approvals, bot and area
code, and more than 50 other gateway files read it for reasons that had nothing
to do with projects.

| Folder in `apps/mcp/src` | Owner | Holds |
|---|---|---|
| `projects/` | Projects | Creating, numbering, save rules, lifecycle steps, and reading or writing an approval into `lifecycle.csv`. Only the wiring: the rules are in `packages/projects`, and what runs inside the workspace object is `packages/projects/object/` |
| `organization/` | Organization | The position notes as a chart, numbers, memory, the simulator |
| `approvals/` | Shared | Approval policies and where they live, votes, quorum, routing, the decision grants and record |
| `seats/` | Shared | A position's id, the tree over positions, who may act for whom ([organization-apart](./organization-apart.md)) |
| `asks/` | Shared | Rules about asks, and the sheet that keeps `ask_lead` answers |
| `botRunner/` | Bots | Running a bot, and waking one when an approval clears its step |

- **`organization/`, `approvals/` and `asks/` never import `projects/`.** An approval reads and writes its step through
  `apps/bindings/decisions.js`, the one place that names Projects for it. With
  that binding empty, a decision about a project is refused by name, and the
  chart, the inbox and position reviews carry on.
- **The gateway's own tools never name an app.** Reading a note by its id,
  mail to a project, orient's health, converting a page and changing a sheet's
  rows ask `apps/notes.js`, as does a bot's check-in for what an app hands the
  object first (`beforeCheckIn`), which asks each app in `apps/bindings/notes.js`. A
  folder query asks `apps/bindings/query.js`. With no app there, an id is not
  found and the rest treat the note as any other. An app answers with words
  and paths, never access: the tool still opens the note under its own checks.
- **An app's gateway folder only passes calls through.** Projects' folder imports
  nothing from the gateway but `apps/`, and each of its files has its reason in
  `appFolders.test.mjs`: a new one fails until it has one. A rule goes in the
  package. What any app could use goes in `apps/`, and the app declares its part:
  which sheets its object has not read (`apps/unreadSheets.js`), and which line of
  a folder's front matter says who hears its mail (`apps/folderMail.js`).
- **A read only an app's screens need is declared, not routed.** The app's
  manifest names it (`agent` in place of `mcp`) with the tool call that gives
  an agent the same answer, and `POST /files/app-action` serves every such
  read. It must be `notes.read`, runs under the limits of the app's tools, and
  is refused while the app is off. Making it a tool would add words to every
  assistant's tool list for an answer they already have; a route of its own
  would leave the app's code in the gateway. Projects' `unreached` is the
  first (`appActionRoute.test.mjs`).
- **Context's own save rules are not an app's.** Position numbers and the
  `ask_lead` sheet's check run in `apps/hostStages.js`, after the apps' stages
  and on the text they leave. They hold with every app turned off or taken out.
- **`approvals/` takes nothing from `organization/`** (2027-01-01). It asks for
  the chart by name, and only the simulator, which replays approvals, reads the
  other way ([organization-apart](./organization-apart.md)).

`apps/mcp/test/appFolders.test.mjs` fails when an import breaks these lines.
Reversing it puts one app's code back in another's folder, and removing the
second app then breaks the first.

## The workspace object's files, by owner

`apps/mcp/src/workspaceStore` holds nothing of Projects': its 27 files there moved
to `packages/projects/object/`, and the object reaches them only through the lists in
`apps/bindings/`. They import nothing of the gateway's, as nothing in an app
package may, and the object hands them all they use ("What an app is handed in
the object", below). Both SQL guards (`check-do-sqlite-scans.mjs`,
`check-note-walks.mjs`), and every other guard over the gateway's source, read each
`packages/*/object/` too (`scripts/gatewayFolders.mjs`).
The labels say who owns the files of other apps still in it.

| Owner | Files |
|---|---|
| Who a position reaches, Context's ([organization-apart](./organization-apart.md)) | `orgChart*`, `position*`, `cutOver`, `commentRoles` |
| Organization, to move | `orgLive`, `orgOwed`, `positionNumbers` |
| Shared approvals and obligations | `decisionLedger`, `obligations`, `obligationLog` |
| Bots | `bot*`, `darkRelay`, `serveBotCheck` |
| Shared by Areas and Bots | `routinesWatch` |
| Mail | `mail*`, `texInbox`, `threadMail`, `privateOwnerMail` |

What mail, bots and asks also use is in a file of its own, not in a Projects
one: how an `area:` line is compared (`lists/areaKey`), due times (`dueWords`), short lines (`shortWords`), names in a line
(`lineNames`), an ask's read allowance (`readLimit`), and whether a status word
says finished (`lists/finishedStatus`). `appFolders.test.mjs` fails when a file of the
object's reads one of Projects', or one of them comes back here. Only
`apps/bindings/` reaches into `projects/` at all. The routes in `live/` that
serve the Projects List ask the object by name. With no Projects here it serves
no such ask, so the List answers `not_object` and a folder page reads each
sheet itself.

## How an app does work inside the workspace object

The object names no app. It runs what `apps/bindings/object.js` lists: an app
there gives its timed jobs and a `start` that returns what it does when a note
is stored, once its text has changed, and when the tree changes
(`apps/objectApps.js` has the contract). Projects registers
`packages/projects/object/projectObject.js`.

- An app's hook that throws is logged as `object_app_failed` with the app and
  the hook. It never fails the save or stops another app's.
- A job's kind and its log event keep their names, so what is already waiting
  in `ws_due` still runs.
- A bot's work list asks every app for its rows, what it knows of the queued
  items, who holds the work a note sits in and whether a block may stand. A
  failure there is the check-in's to handle, as a short list would read as
  complete.
- Turning an app off or on reaches every app (`switched`). What stops while it
  is off is the app's own decision.
- `objectApps.test.mjs` runs Areas' real routines through the same contract,
  so it isn't shaped to one app, and runs the object with no app registered:
  notes save and move, the alarm runs and a bot's check-in answers.

**Questions an app answers there** are listed in `apps/bindings/facts.js`
(contract: `apps/objectFacts.js`): the names, which of them share one read
allowance, what each is charged as, whole calls such as `ws.lifecycle.*`, and
what a saved spreadsheet hands over. `facts.js` and `serve.js` judge the reader
as before and never name the app.

- It is a list of its own because the gateway reads the names too, and must
  not load what runs only in the object. For the same reason nothing an app
  answers with may import `facts.js`; `orgChartFacts.js` was split from
  `orgChart.js` to keep that so.
- `objectFactsContract.test.mjs` holds each ask's name and charge, and runs
  position numbers through the same contract with Projects left out.
- Position numbers are Organization's (`positionNumbers.js`). Their counter
  stays in `ws_project_ids`, so no number is handed out twice.

**Asks an app keeps on its own notes** are listed in `apps/bindings/asks.js`
(contract: `apps/objectAsks.js`), by the thread its rows are kept under:
`assignee`, `finished` and `lifecycle:` are Projects'. Mail, Needs you and a
bot's queue ask it what such an ask says, whether closing it accepts it, and
whether only a save of the note moves it on. No rule and no age closes one.

- With no app registered, rows left under those threads are ordinary asks on a
  page: listed by the page's title, and anybody they wait on can close them.
- It is apart from `bindings/object.js` because mail reads it. What an app
  registers there loads nothing that reads mail, or the modules would load in
  a circle.

**Mail inside an app's own folder** is listed in `apps/bindings/mail.js`
(contract: `apps/folderMail.js`): which note holds it and who answers it, for
Projects `mail.md` and its `owner:` line. That the first bot named there with a
card hears it is Context's rule, the same for every app. The thread list still
calls the folder a thread belongs to its `project`, which is that API's word.

**What bot runs used** (`runUse.js`) is Bots': a run names what it is for, and
the ledger keeps the id. The app that numbers folders answers which id a named
folder has (`idsOfFolders`, from its `serve`). With none, such a run is counted
under no id. The table keeps its name, `ws_project_use`.

**What an app keeps in the note index.** `workspaceStore/noteIndex.js` keeps
one row a note: the id its front matter holds, plus the columns apps declare.
It marks changes, applies them in batches, sweeps for what nobody marked and
finds the live notes. An app's `start` returns its part: the columns, which
notes are its own, how to read an id and how to fill the columns. Projects'
is `projectIndex.js`.

- The tables keep the names `ws_project_index`, `ws_project_dirty` and
  `ws_project_index_state`. A rename would rebuild every workspace's index and
  hold back each list until it was done.
- Two apps can't declare one column, and only one app reads ids, since a row
  holds one. If no app reads ids for a while and one comes back, the index is
  read again from the notes: rows written in between hold no id.
- `workspaceIndex` is the object's own ask. A declared index that lists by id
  or includes something more needs an app to offer it (`lists`); with none
  offering it, the answer is `unknown_index`.

## How an app's action reads and saves notes

Outside the object an app's action gets `notesAs(...)` (`apps/callerNotes.js`):
notes as the person or bot who asked may use them. It is a handful of calls,
`read`, `stored`, `save`, `taken`, `sees` and `seenAlike`, and each runs the
gateway's own read or save. So access, the etag, the audit line and every save
rule hold without the app knowing them.

- **No session, scope, store or key reaches the app.** The binding makes
  `notesAs`, and what is special about an action's saves (`own`) is the
  binding's to say. Passing the gateway's functions through one by one would
  have kept every app tied to their arguments.
- A note the caller can't open and one that isn't there both read as `null`,
  so an app can't tell somebody that a hidden note exists. `taken` is the one
  call that counts hidden notes, because two notes can't share a name; its
  answer is for refusing a name, checked against `sees` before it is said.
- `conflict` is a flag. An app that wants to try again must not read the
  sentence written for people.
- A drawing is named as one, with no text, so nothing an app saves can write
  over it. `stored` does the same for a sealed note. `read` opens one the
  caller may open, as `read_note` does, and says `sealed`, so an app doesn't
  copy it into a plain note.

`callerNotes.test.mjs` holds each of these. Reversing it means every app
imports the gateway's read and save files again.

**Work that follows a save, or an owner's pass, has no caller.** It gets
`workspaceNotes(...)` (`apps/workspaceNotes.js`): notes' properties, a note as
its history has it, a save over exactly that version, the writer's name, a log
line and a step in the trace. It can't read as somebody or say who sees a note.

- `beside(target, note)` is its one call about access: a new file is seen as
  the note it sits by, or isn't made. The gateway judges that, never the app,
  and nobody new sees the words copied into it.
- An app puts no question to the workspace object itself. Its binding hands it
  its own ones by name (`projects/workspace.js`), so it can't ask for another
  app's or Context's.
- A row's tier is written before the text it covers, so a private note's
  neighbour is never briefly the team's.

`workspaceNotes.test.mjs` holds these.

**Work done in somebody's own name behind their call** gets
`sessionNotes(...)` (`apps/sessionNotes.js`): an approval written into a
lifecycle, or the planning step closed after a save. Its save is that session's
own tool call, so a hold, a limit and the history are the ones any call has.

- `inPerson()` answers whether this is a signed-in person's own live grant. A
  helper's session, a chat's, a test's, or one whose store is another's says
  no. An app may only refuse on it, never learn who it is.
- A save counts only when the answer says that note was written. Anything else
  is a conflict or a refusal.

`sessionNotes.test.mjs` holds these.

`seatsAs(...)` (`apps/seats.js`): a seat's title, who is starting a check, who
sees a folder's mail, the one-time ticket and its answer. The rules are the
ones `ask_lead` uses, so a ticket still belongs to the computer run that took
it (`apps/seatRun.js`). `seatCheck.test.mjs` holds these.

**Projects' folder takes nothing else from the gateway** (2026-12-31, from 51
files the day before). It imports `apps/` and packages alone, and
`appFolders.test.mjs` fails on anything more. What an app needs next is a
helper here for every app, or a rule in its own package.

## What an app is handed in the object

An app never holds the object or its database. `start` gets what
`apps/objectHost.js` and `apps/objectDb.js` make for it:

- **Readers:** a note's text, places, front matter and the folder jobs, the
  bots here, a reader for one person, and a bot's work list. None of them
  writes a note, moves one or says who can open it.
- **People** (`apps/objectPeople.js`): who a written name is, whose a bot is,
  and which bot goes through a person's asks. Whose bot may answer for whom
  stays the object's rule, so an app can't send one person's asks to another
  person's bot by reading a card itself. `people.once()` is the same for a
  pass over a list: finding the areas folder reads every folder.
- **The database:** `exec` for the app's own statements, `together` to run several as one, and the object's
  helpers already bound: asks and their log, seats, numbers nobody is given
  twice, whether an app is on. Those write tables every app shares, and
  remember by the handle they were given.
- **What it may set off:** a message to a bot or a bot started now, a row in a
  bot's queue (`inbox`), and its own timed jobs (`arm`). It also gets the
  Worker's settings (`env`), whole.
- What `start` returns is handed back to the app's jobs and calls, so an app
  keeps nothing on the object.

`appFolders.test.mjs` fails when Projects' part names the object or its
database, or imports anything of the object's. A statement of the app's own can still name any table.

**This stops mistakes in reviewed, bundled apps. It is no wall against hostile
code.** An app from outside would need one, such as an isolate and a store of
its own.

It costs one function call a statement and no row
(`projectCosts.workerd.test.mjs`).

## What Projects keeps in the database

Sixteen tables, each written by Projects alone. Where a table can be rebuilt,
the notes and `lifecycle.csv` hold what it says.

**Copies of notes and sheets.** Rebuilt by reading them again, which a check-in's
sweep does for each sheet `ws_lifecycle_files` no longer has:

| Table | Holds | Lost if it were emptied |
|---|---|---|
| `ws_project_sheets` | Each sheet as the List draws it | Nothing |
| `ws_lifecycle_files` | Which version of a sheet was read | Nothing |
| `ws_lifecycle_unknown` | Names a step waits on that reach nobody | Nothing |
| `ws_step_requests` | What a step asks a person | Nothing |
| `ws_project_saves` | When a project's page was last saved | Nothing after its next save; its tree row has a time too |
| `ws_lifecycle_asks` | Which bot each open step waits on | Since when, where the sheet has no time |
| `ws_assignee_routes` | The person and assistant last told of a project | That the current one was told: a rebuilt row tells nobody |
| `ws_project_holders` | Who holds a project | When they got it, and which bot passed it to them |

**Facts about a project that no note says:**

| Table | Holds | In the note today |
|---|---|---|
| `ws_project_finishes` | Who finished it and who has yet to accept | The status, owner and acceptance, not who finished it |
| `ws_project_cant` | Who said they can't do it | The words (`cant:`), not who said them |
| `ws_project_raised` | Which manager it went up to, why and when | Nothing |

**Bookkeeping.** Can't be rebuilt from any note:

| Table | Holds | Lost if it were emptied |
|---|---|---|
| `ws_project_stalls` | Alerts sent, for 30 days | The same alerts go out again |
| `ws_project_meta` | When the stall watch began and next looks | A step already late by then never alerts |
| `ws_project_passes` | A day's handovers between two bots | A bounce is noticed later |
| `ws_share_bots` | Which bots were busy at the last look | How long each has been idle, so none is offered work for half an hour |
| `ws_share_waits` | Projects waiting on a busy bot | How long they had waited |

Two limits on moving these into notes. A save of a project's page ends its time
with a manager and counts as an update, so writing `ws_project_raised` or an
alert there would undo it. And three of the copies say who was told last, which
is how one change tells somebody once.

The number counter, `ws_project_ids`, is the object's and not in the sixteen. So is `ws_last_asked`, whom an app's note asked at its last save (`db.lastAsked()`), and
`ws_last_read`, which save of it the app last read (`db.lastRead()`).
Notes hold the numbers in use, not one whose note was deleted, so a rebuilt
counter could give a number out twice.

The object's own code names none of the sixteen (`appFolders.test.mjs`). What it
needs of them it asks every app: who waits on what (`waiting`, `describe`,
`mark`), which work some words name, and where that work is (`named`, `places`,
`apps/mcp/src/apps/objectApps.js`).

Reversing this means taking an app out needs edits in the object itself.
