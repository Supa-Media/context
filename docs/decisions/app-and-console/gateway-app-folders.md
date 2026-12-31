# Each app's gateway code has its own folder

SUPA-542, 2026-12-30. Dev2 asked for Projects to become an app Context can run
without, and for the tangled code to be sorted once for every app. Until this
date `apps/mcp/src/projects` also held the org chart, approvals, bot and area
code, and more than 50 other gateway files read it for reasons that had nothing
to do with projects.

| Folder in `apps/mcp/src` | Owner | Holds |
|---|---|---|
| `projects/` | Projects | Creating, numbering, save rules, lifecycle steps, and reading or writing an approval into `lifecycle.csv`. `projects/object/` is what runs inside the workspace object |
| `organization/` | Organization | Positions, the chart, assistants' powers, policy paths, the simulator |
| `approvals/` | Shared | Approval policies, votes, quorum, routing and the decision record |
| `asks/` | Shared | Rules about asks, and the sheet that keeps `ask_lead` answers |
| `botRunner/` | Bots | Running a bot, and waking one when an approval clears its step |

- **`organization/`, `approvals/` and `asks/` never import `projects/`.** An approval reads and writes its step through
  `apps/bindings/decisions.js`, the one place that names Projects for it. With
  that binding empty, a decision about a project is refused by name, and the
  chart, the inbox and position reviews carry on.
- **The gateway's own tools never name an app.** Reading a note by its id,
  mail to a project, orient's health, converting a page and changing a sheet's
  rows ask `apps/notes.js`, which asks each app in `apps/bindings/notes.js`. A
  folder query asks `apps/bindings/query.js`. With no app there, an id is not
  found and the rest treat the note as any other. An app answers with words
  and paths, never access: the tool still opens the note under its own checks.
  `tools/notes/seatCheck.js` still imports Projects, because checking a step is
  Projects' own tool and moves there with its other actions.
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
- **`approvals/` and `organization/` still read each other.** An approval asks
  the chart who owns an area, and the simulator replays approvals. That is
  Organization's extraction to settle, after Projects passes.

`apps/mcp/test/appFolders.test.mjs` fails when an import breaks these lines.
Reversing it puts one app's code back in another's folder, and removing the
second app then breaks the first.

## The workspace object's files, by owner

`apps/mcp/src/workspaceStore` holds nothing of Projects': its 27 files there moved
to `projects/object/`, and the object reaches them only through the lists in
`apps/bindings/`. The labels say who owns the files of other apps still in it.

| Owner | Files |
|---|---|
| Organization | `org*`, `position*`, `actorLinks`, `cutOver`, `commentRoles` |
| Shared approvals and obligations | `decisionLedger`, `obligations`, `obligationLog` |
| Areas | `areaRoutines` |
| Bots | `bot*`, `darkRelay`, `serveBotCheck` |
| Mail | `mail*`, `texInbox`, `threadMail`, `privateOwnerMail` |

What mail, bots and asks also use is in a file of its own, not in a Projects
one: how an `area:` line is compared (`lists/areaKey`), due times (`dueWords`), short lines (`shortWords`), names in a line
(`lineNames`), an ask's read allowance (`readLimit`), and whether a status word
says finished (`lists/finishedStatus`). `appFolders.test.mjs` fails when a file of the
object's reads one of Projects', or one of them comes back here. Three routes in
`live/` that serve the Projects List still read `projects/object/` themselves.

## How an app does work inside the workspace object

The object names no app. It runs what `apps/bindings/object.js` lists: an app
there gives its timed jobs and a `start` that returns what it does when a note
is stored, once its text has changed, and when the tree changes
(`apps/objectApps.js` has the contract). Projects registers
`projects/object/projectObject.js`.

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
Projects `mail.md` and the first bot its `owner:` names. The thread list still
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

Reversing this means taking an app out needs edits in the object itself.
