# Context SDK

Use this workspace package for new user-facing operations in Context. The host supplies the signed-in transport and workspace. The gateway continues to decide access, validate inputs and record the operation. An SDK definition grants no access.

## Declare an app

`defineApp` validates and freezes a copy of a plain data manifest. For example, a read-only directory can describe the fields it needs and give its view a stable ID.

```ts
import { defineApp, noteViewQuery } from "@context/sdk/app.js"
import { queryNotes } from "@context/sdk/operations.js"

const directory = defineApp({
  id: "team_directory", name: "Team directory", version: "1.0.0", schemaVersion: 1,
  permissions: ["notes.read"],
  indexes: [{ id: "list", version: 1, fields: ["title", "owner"] }],
  actions: [],
  views: [{ id: "list", index: "list" }],
})

const request = queryNotes.request({ folder: "team", ...noteViewQuery(directory, "list") })
```

A view can reference a declared index when the app declares `notes.read`. The SDK resolves the app ID and selected fields locally. An unknown view or one without an index fails before the host sends a request. Views without an index remain valid for UI that needs no note query.

Use a lowercase letter followed by up to 31 lowercase letters, digits, hyphens or underscores for the app ID. Pass it as `app` to `createDataClient` for cost reporting. The gateway groups unrecognized IDs under `unknown`. Changing the ID cannot grant access or reset a workspace budget.

[Projects](../projects/manifest.js) declares two views and maps each action to an MCP tool and a declared permission. The [gateway catalog](../../apps/mcp/src/apps/catalog.js) selects the bundled apps. A manifest alone grants no permissions, registers no handlers and runs no migrations. Its index declarations describe projections over existing data.

### Register server actions and save hooks

Declare each action's ID, permission and MCP route once. The [Projects declarations](../projects/actions.cjs) serve both the manifest and the Tex client: how a call becomes each action is beside them in [`contract.cjs`](../projects/contract.cjs), and `node scripts/app-contracts.mjs --write` copies both into the contract Tex installs. A pull request check fails while the copies are out of date. A dedicated tool can require `tier: "private"`. An action carried by `write_note` uses `family: "write"` and the existing note write gate. The gateway checks the target workspace's switches, the caller's authority and workspace admission before the app runs.

Keep the [catalog](../../apps/mcp/src/apps/bindings/catalog.js) safe for Convex. Bind schemas there and executable code separately in [server bindings](../../apps/mcp/src/apps/bindings). Missing and undeclared handlers fail registration. Only bundled code can subscribe to a save. The optional `hooks` array accepts `checkSave`, `prepareSave`, `sheetSaved`, `appSaved`, `toolSaved` and `noteCopied`. These require `notes.write`. Up to eight handlers run per stage in catalog order. A refusal stops validation. `noteCopied` sees the text of a note being copied before the copy is stored, a batch at a time, and answers what each copy holds. Prepared follow-up work runs once per confirmed save, and integrity checks continue when the UI or tools are hidden.

A [gateway budget](../../apps/mcp/src/apps/budget.js) limits ordinary action and hook invocations to 64 read requests and 8 mutations through the covered store methods. Nested views share the remaining allowance. Read actions receive zero note mutations. Private maintenance actions get 512 and 128 respectively, with stricter pass limits inside Projects. The workspace object also enforces SQL budgets. These checks support reviewed code and do not sandbox arbitrary plugins.

### Add a read only your screens need

Declare `agent` instead of `mcp` when an app's own screen needs a read that agents already get another way. Name that tool call. The permission must be `notes.read`, so the read can change nothing.

```ts
{ id: "unreached", permission: "notes.read", agent: { tool: "orient", args: { about: "health" } } }
```

Bind its argument schema and handler as you do for a tool. The handler gets the store and the arguments, and no scope or access rules. It may only answer from calls the store already judges for the reader. It adds no tool and no text to anyone's tool list. A screen asks with `readApp.call(send, { app, action, args })` from `@context/sdk/operations`. The host's `send` posts to `POST /files/app-action` with the open workspace. The gateway refuses the call while the app is off, checks the arguments and applies the read limits above. Register the screen's call under `appReads` in `scripts/sdk-guard.mjs`, and test that both paths give the same answer to someone with limited access.

### Register settings and views

Declare the existing host surfaces under `ui`. Each surface names one of the app's views. A folder role follows the workspace folder even after the owner renames it. The host registers reviewed components by app and view ID. Workspace files cannot introduce a renderer.

```ts
import { registerUI } from "@context/sdk/ui.js"

const app = defineApp({
  ...directory,
  ui: {
    description: "Show the team directory.",
    offMeans: "The folder opens as ordinary files. All notes stay in place.",
    surfaces: [{ id: "folder", role: "team", view: "list" }],
  },
})
const catalog = registerUI([app])
const binding = catalog.folder("team")
```

`catalog.settings` supplies the Apps page in Settings. `ui.offMeans` is what the page says before an app goes off; its first sentence alone is shown beside an app that is off, so lead with what becomes of its notes. An app with actions also declares `ui.tools.description` and `ui.tools.offMeans`. The SDK generates a separate tools switch using the declared MCP names. The [Projects presentation](../projects/presentation.js) supplies these declarations to both the full manifest and the console, keeping query code outside web startup.

### Draw a screen

Import controls, colours and spacing from `@context/sdk/screens`. An app's screen imports nothing from the host.

```tsx
import { ListGroup, ListRow, space, useThemedStyles } from "@context/sdk/screens"
```

The [contract](screens/index.d.ts) lists what is there. The host supplies the code by pointing its bundler at its own controls, so this path works in a screen and throws in plain Node. The console's list is [sdkHost.js](../../apps/mobile/sdkHost.js). Before adding a control, check that a second app needs it too.

### Draw a page

A page says what it needs, and is drawn when all of it is in.

```tsx
import { answered, Page, unanswered } from "@context/sdk/page"

<Page name="home" of={`${workspace} ${role}`} words="Opening Home"
  needs={{ pins: pins === undefined ? unanswered() : answered(pins), notes: answered(kept, serverIsAsked) }}>
  {({ pins, notes }) => <Home pins={pins} notes={notes} />}
</Page>
```

- **The drawing only ever gets answers.** It has no way to ask whether something came, so it can't draw half a page. "Not answered", "none" and "refused" are different needs, made with `unanswered`, `answered` and `refused`.
- **The page before stays** for up to a second, and can't be pressed. Then the # is drawn. No page writes a loading state of its own: `scripts/sdk-pages.mjs` counts the ones left, file by file, and a count only goes down.
- **`of` is whose page it is:** the workspace, the folder and the reader's clearance. Another `of` never draws this one's answers.
- **`answered(value, true)`** is from this device with the server still asked. Newer answers that come one by one are drawn together, when the last is in.
- **`unanswered(value)`** says what to draw when nobody could answer, as with no connection. It is used after 2.5 seconds. Without one the page goes on waiting. A page already drawn keeps its last answer instead.
- **`WholePage`** is for a page written before this one, with reads of its own: `<WholePage name="folder" of={folder} whole={everythingIsIn} words="Opening the folder">`. Add `fills` where the page scrolls inside itself. Write a new page with `<Page>`.
- **Coming back waits for nothing.** The host keeps what each page was last drawn from, in memory, for the person signed in (`PageMemoryProvider`).
- **It slides in when it is drawn,** not while there is nothing to show.

### Move something

Say what changed, never how it moves. The one curve and the speeds are the host's (UI guide, section 6), and reduced motion is handled.

```tsx
import { Reveal, Settle } from "@context/sdk/screens"

<Reveal open={problem !== null}>{problem}</Reveal>
<Settle>{about}</Settle>
```

- **`Reveal`** is something that comes or goes. Its room opens and closes, and what it held stays drawn while it closes.
- **`Settle`** is a block that is there and changes height.
- No screen runs an animation of its own: `scripts/check-hand-set-styles.mjs` counts the ones left, file by file, and a count only goes down.

### Draw a folder

An app with a job in a folder answers a [contract](folder/app.d.ts) in three parts, and the host calls it instead of importing its files: `FolderAppReads` for the host's own reads, `FolderAppItems` for what other pages say of its items, and `FolderAppViews` for the folder's page. The host draws the page, makes the page's writes and passes what the app may use. The one save an app makes itself is a row's sheet, as the reader, through the `SheetHost` it is lent. The org chart and the people on it are optional, and the page must work without them.

The app reads the page's notes from `@context/sdk/folder` and takes the page's own rows and faces from `@context/sdk/folder/parts`. The host supplies both, as it does the controls. Keep code that only reads clear of `parts`, so reading a folder never loads a screen.

### Show another app's things

An app may show what another app keeps, and never needs it. If it is there it is drawn. If it isn't, nothing is.

```tsx
import { IfAction, IfFolder, IfRows } from "@context/sdk/together"

<IfRows folder="projects" where={{ meeting: note.id }} select={["title", "status"]} limit={5}>
  {(rows, more) => <Projects rows={rows} more={more} />}
</IfRows>
<IfAction id="projects.create" from={note} />
```

`IfFolder` and `IfRows` read notes, so they work while the other app is off. `folder` is the folder's job, so a renamed folder is still found. `IfAction` draws the other app's own button, and only while that app is on: the page chooses the place and says which note it is on, and the button brings its words, its form and what pressing it does. Each part takes `otherwise` for what to draw instead.

A missing folder, no rows, no access, an app that is off, a failed read and a section that broke all look the same, so write no checks of your own. While rows are being read nothing is drawn. Only a fault reaches the host's `onFault`, and it never names what the reader may not see. A page's questions go out together, each is for one folder layer, and a change in that folder asks once more.

Notes filed across many folders, such as meetings by month, come from the owning app's index instead of a folder. Give its public name, and expect rows only while that app is on. Each row's `title` is the note's own, or else its heading. A row edited in this window is read again at once. Anything else arrives with the next background sync.

```tsx
<IfRows index="meetings.notes" where={{ project: project.id }} sort={{ started: "desc" }} select={["title", "started"]} limit={5}>
  {(rows) => <Meetings rows={rows} />}
</IfRows>
```

**Offer something.** List it in the manifest, then run `node scripts/sdk-offers.mjs --write`, which updates [offered.json](offered.json). The parts accept only names on that list, so a wrong one doesn't compile.

```js
offers: [
  { id: "projects.make", permission: "notes.write", was: ["projects.create"] },
  { folder: "projects", columns: { title: "text", owners: "list", meeting: "text" }, filter: ["meeting"] },
  { index: "notes", columns: { title: "text", started: "text", project: "text" }, filter: ["project"] },
]
```

An offer is a promise, and the check compares the list with main. An action's public name is not its manifest action's `id`, so the app may rename its own. To rename the public one, keep the old name in `was`: it goes on working, and code that still says it stops compiling. A column can't be renamed or retyped, because people's notes hold it. Offer a new one beside it. `filter` names the text columns a list may find its rows by. An offered index is one of the app's own with `scope: "workspace"`, chosen by a property. Its public name is the app's ID and the index's, so that ID stays. Every `IfRows` gives the exact value of one, or it doesn't compile: a list drawn on every page can't ask for a whole folder.

**Use something.** List it under `uses: [{ id: "projects.create" }, { folder: "projects" }, { index: "meetings.notes" }]`, and draw each of your pages in the package's `tests` with every host from `togetherCases` (`@context/sdk/togetherCases`): each used thing missing, all missing, and all there. The check fails when `uses` and the screens disagree, or when nothing draws them.

### Upgrade an installation

`installationRecord(app, saved)` from `@context/sdk/installation.js` validates a saved record and returns the current record. A new install starts on the current schema. To add declared surfaces to an older installation, increment `schemaVersion` and declare the binding step. Projects uses this upgrade.

```js
migrations: [{ from: 1, to: 2, bind: ["folder", "controller"] }]
```

A workspace that skipped releases follows each consecutive step, up to 16. Missing steps, unknown fields, index changes no step declares, changed bindings and newer releases or schemas block reinstallation, with the reason. The saved record stays as it was. A step can add declared view bindings and change index versions. It cannot read or rewrite notes, change permissions or execute code. Reading compatibility leaves settings untouched. Re-enabling commits the complete record and switch together using the host's conditional settings write where available. Removing an app retains its record and separate tools preference.

To add, change or retire an index, raise its version in `indexes`, increment `schemaVersion` and declare the change in the same step. `from: null` adds the index and `to: null` retires it.

```js
migrations: [
  { from: 1, to: 2, bind: ["folder", "controller"] },
  { from: 2, to: 3, indexes: [
    { id: "stalled", from: null, to: 1 },
    { id: "list", from: 1, to: 2 },
  ] },
]
```

`defineApp` refuses changes that do not chain to the declared versions. Then add the new record to the end of `scripts/sdk-app-releases.json`. A test upgrades every record in that list, so a release that forgets a step fails before it switches the app off for anyone. An install that was left on keeps working without a settings write. The new record is saved the next time someone turns the app on. No upgrade rewrites a note. A folder index is only a projection and has no rows to rebuild. A workspace index rebuilds its rows from cached facts, in the batches described under [workspace indexes](#workspace-indexes-and-installed-apps), and only when the set of `where` rules across the bundled apps changes. That rebuilds the rows of every property index, so each withholds its answer until it is done.

## Record audio

Use one import on iPhone, Android, Context desktop and the web. The SDK
selects the driver automatically and exposes optional features through
`recordings.capabilities`. See the [recording guide](../recordings/README.md).

```ts
import { createRecordings } from "@context/sdk/recordings"

const recordings = await createRecordings({ ownerId, workspaceId, isCurrent })
await recordings.recover()
const take = await recordings.start({
  sources: ["microphone"], locale: "en-US", transcription: { mode: "local-only" }
})
```

## Record as an app

`createRecordings` above is the device layer. The host uses it. An app with its own screens is handed an
`AppRecordings` (types in `@context/sdk/recordings`), made by the host for that app by name. It covers:

| Part | For |
|---|---|
| `recorder` | A recorder for one workspace. The app gives the recording its id and gets words and plain trouble back |
| `unsent` | Audio kept because its words are not stored yet: how much, send it, forget it after a confirmed discard |
| `consent` | Whether audio may leave the device. The question is Context's own; the app only says where to draw it |
| `live` | Loudness and the words being heard now, for drawing |
| `tabs` | Which recordings another tab of the browser is making |
| `microphone` | Say the app has the microphone, so dictation waits |

An app reaches only its own recordings. Another app's id answers as if there were no such recording. It never gets audio,
a clip, a token, who else has the microphone, or which consent words the person agreed to. Resolve `deliver` and
`persistTranscript` only once the words are stored, because the audio is deleted next.

## Dictate a message

Use `createDictation()` from `@context/sdk/recordings` for temporary speech
input. The SDK selects the driver. The app shows partial text, commits final
phrases to the active draft and waits for completion before sending.
See [message dictation](../recordings/README.md#message-dictation).

## Read a note by path

Use the signed-in workspace transport for one note or a batch of up to 50 paths.
The host handles grants, timeouts, response validation and explicit gateway handoffs.
The operations keep no completed answers.

```js
import { readNote, readNotes } from "@context/sdk/operations"

const opened = await readNote.call(send, { path: "team/plan.md" })
const batch = await readNotes.call(send, { paths: ["team/a.md", "team/b.md"], plain: true })
```

Use `peek: true` for a preview or `background: true` for an edit without a read
receipt. Choose only one. A batch with `plain: true` requests stored Markdown.
For MCP, use `readNote.mcp({ path })` or `readNotes.mcp({ paths })` with local
Markdown addresses. MCP uses its own read semantics and rejects app-only modes.

## Query a folder

Use `createDataClient(send)` from `@context/sdk`. The host's signed-in `send(path, body)` posts JSON to the workspace gateway and returns the parsed response. The SDK uses `POST /files/folder-notes`. The console adapter is `queryNotesThroughGateway`.

```ts
import { createDataClient } from "@context/sdk"

const products = createDataClient(send).table("products")
const options = {
  where: { price: { lt: 50 }, status: "active" },
  sort: { price: "asc" },
  select: ["price", "status"],
  limit: 10,
} as const
const page = await products.query(options)
if (page.nextCursor) {
  const next = await products.query({ ...options, cursor: page.nextCursor })
}
```

For MCP, call `fetch` with these arguments. The SDK can build the same call with `queryNotes.mcp({ folder: "products", ...options })`.

```json
{
  "id": "products/",
  "args": {
    "query": {
      "where": { "price": { "lt": 50 }, "status": "active" },
      "sort": { "price": "asc" },
      "select": ["price", "status"],
      "limit": 10
    }
  }
}
```

Both return a page with `kind: "noteQuery"`, `rows` and `nextCursor`. Each row contains the workspace `noteId`, current `path` and `properties`. MCP returns the page in `structuredContent` and as JSON in the first text block. For an edit, read the full note by its ID and path and use the full etag. A page carries no save token. The older MCP interface takes `list_notes` with `prefix` and `query`. Omitting `query` on either transport preserves the original folder listing.

### What counts as a row

The folder path selects one level. `products/chair.md` and `products/desk/about.md` are rows. The folder's own `products/about.md` belongs to its parent. Deeper notes such as `products/desk/tasks.md` are outside this query. Each page checks access again. Encrypted notes have no searchable properties.

### Values and ordering

- Top-level properties follow `noteProperties`. Returned values are strings or string lists. No schema declaration or manual index is required.
- Combine up to 12 fields with AND. A literal means `eq`. Operators are `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `contains` and `exists`. A range can use both `gte` and `lt`. Missing keys match only `exists: false`. Use `contains` for an exact list member or a substring. Text is case-sensitive.
- Pass a JSON number for numeric comparisons. For example, `{ "price": { "lt": 50 } }` treats `"2"` as two and skips `"unknown"`. Numbers use JavaScript finite decimal precision. String comparisons are lexical, including ISO dates. Boolean equality compares the words `true` and `false`.
- Sort by one property, ascending or descending. Decimal values sort numerically, then text sorts lexically, then lists and missing values come last. Ties and the default order use ascending note IDs.
- Omit `select` for all properties or choose up to 32 keys. An empty array returns just the row metadata and empty properties.

### Limits and changes

A page defaults to 25 rows, at most 100, and can end early near 48 KiB. Pass the same query with `cursor` set to `nextCursor` until it is null. If the visible matches, paths, versions or query change, restart on `stale_cursor`. The cursor never grants access.

Each page checks access again. The workspace can reuse one bounded order or cold-repair checkpoint for the same query and visible identities. A database write, another query or object restart can evict it. SQLite uses its existing folder and note keys. A warm query reads cached fields without opening note bodies. Missing or old facts are repaired within a budget. Repeat the same request on `retry_query` after a cold read or a concurrent folder change. A cold request repairs up to 100 notes and about 4 MiB, allowing the first larger note. Narrow the folder on `folder_too_large` (over 2,000 visible candidate notes or a truncated manifest), and request fewer fields on `select_fewer_properties`. `incomplete_properties` means the existing fact cache could not represent a note. `note_query_unavailable` indicates unavailable storage or permissions. A request is limited to 4 KiB including space reserved for the cursor. On `sort_too_large`, narrow the filter or choose another sort key. Text sort keys together can use up to 2 MiB of UTF-16 storage. No incomplete page is reported as complete.

### Saved views, totals and links

```ts
const data = createDataClient(send, { app: "projects" })
const projects = data.table("projects")
const where = { status: "active" }
const open = projects.view({ where, select: ["title"], limit: 20 })
const saved = JSON.stringify(open)
const first = await data.view(JSON.parse(saved)).query()
const count = await projects.count({ where })
const total = await projects.aggregate({ op: "sum", field: "estimate" }, { where })
const sources = await data.references({
  path: "people/ada.md", folders: ["projects", "areas"], limit: 20,
})
```

A view serializes a validated query definition. The host chooses where to save it.
It carries no cursor, identity, grant or result. Treat filter values as workspace data.
An aggregate uses one authorized folder pass and returns no result rows.
MCP accepts `query.aggregate`, for example `{"op":"count"}`. Numeric operations
`sum`, `min`, `max` and `avg` skip missing, list and nonnumeric values.
An empty sum is zero. Other empty numeric results are null. Arithmetic uses finite
JavaScript numbers and refuses overflow with `aggregate_overflow`.

`linksTo` matches explicit path links in visible source notes, including resolved
relative paths. A bare title such as `[[Ada]]` is ambiguous and excluded.
The filter tests the text of the source. It neither opens the destination nor
confirms that it exists. Narrow the source folder or add a filter if the 8,192
link probe limit returns `too_many_links`. A moved note whose links are awaiting
repair can return `incomplete_properties`.

`references` returns one identity-only page per named folder. Continue each with
`data.table(folder).query({ linksTo: path, select: [], limit, cursor })`.
`queryMany(inputs)` takes 1–8 folder queries and returns their pages in order.
Both methods send one request per distinct page, with no automatic pagination.
Identical in-flight reads share a request within this client. A ninth distinct
concurrent read fails with `query_busy`. Completed pages are never shared.

### Conditional saves and subscriptions

```ts
// save sends the supplied MCP tool call and returns its tool result.
const client = createDataClient(send, { save })
const stop = client.subscribe(change => refreshAffectedViews(change))
const changes = [["status", "done"]] as const
const preview = propertyEdit.apply(markdown, changes)
if ("error" in preview) throw new Error(preview.error)
await client.patch({ path, etag, changes })
stop()
```

Use one client per grant and workspace. Supply the full placed etag from the
note read. Keep optimistic text local until the save succeeds. On a refusal
or lost receipt, discard the preview and reread before deciding whether to edit.
A refused tool result is available as the cause of `property_save_failed`.
Unchanged properties return `structuredContent.unchanged` without a write
or refresh. A shared pending patch sends once. A different patch on the same
note or a third simultaneous write returns `patch_busy`.

`patchMany(edits)` validates 1–8 distinct notes before sending. Each note's
1–32 changes commit together. The batch uses up to two MCP calls at a time
and returns a settled result per note. Handle partial successes individually.
No mutation is retried automatically. The host must supply a signed-in MCP
save transport to use these helpers. Existing mobile cells use their own
conditional whole-note route.

Connect the host's authorized tree events to `client.changed(paths)`. Subscribers
receive one coalesced change per turn. A reset or more than 100 paths yields
`paths: null`. Refresh just the affected views. The SDK opens no socket and
does no polling. Successful local writes emit `patch` or `batch`.
Call `client.invalidate()` on a grant change, unsubscribe and replace the client.
Pending reads reject with `query_invalidated`. Unsent batch edits stop.
A request already sent can still commit.

### Database work budgets

The folder manifest stops at 10,000 raw rows and front-note probes plus an
overflow check. A repair pass reserves at most 4,000 old and new link rows.
Each resident workspace object also accounts for calls, statement runs and
SQLite reads and writes. HTTP 429 or MCP `query_budget_exceeded` /
`write_budget_exceeded` means stop the loop. Wait a minute, narrow a large
folder and refresh. Never fall back to listing everything or resending a save.
See [cost reporting and limits](../../docs/decisions/observability/call-counts.md#sdk-database-budgets).

### Read a complete folder within a budget

With a complete, authorized folder copy, `answerLocally(rows, input)` from `@context/sdk/localQuery.js` returns one page or aggregate using the server's filters and ordering. Reuse its cursor only with the same local rows and query. If it returns `null`, ask the server.

Use `deviceFirst({ device, server, show, drop, refused, signal })` from `@context/sdk/deviceFirst.js` to start both reads together. It shows a local preview while the page is open and the server is pending. A refusal drops the preview. The returned promise always carries the server answer or error.

Use `readNoteRows` with an authenticated page reader. Give each operation its own budget and reuse it across related reads in that operation.

```ts
import { createReadBudget, readNoteRows } from "@context/sdk/readNoteRows.js"
import { queryNotes } from "@context/sdk/operations.js"

const budget = createReadBudget({ attempts: 12, rows: 800, bytes: 1024 * 1024 })
const rows = await readNoteRows(input => queryNotes.call(send, input), {
  folder: "products", select: ["title", "price"], limit: 100,
}, budget)
```

The defaults allow 64 page attempts, 2,000 returned rows and 3 MiB of UTF-8 JSON. Each operation can retry `retry_query` twice and restart once after `stale_cursor`. Failed attempts and discarded pages still count. A repeated cursor, invalid row, partial response or refusal rejects the whole read. Only a terminal page with `nextCursor: null` releases the rows. Callers that need just one page or an aggregate should continue using `queryNotes`.

This budget counts SDK calls and decoded responses. Transport retries such as grant renewal and database work have their own limits. An operation combining two projections may raise the total row and byte limits to 4,000 rows and 6 MiB. The 64-attempt ceiling still applies.

### Read a Projects folder

```ts
import { queryProjects } from "@context/projects"
import { queryNotes } from "@context/sdk/operations.js"

const rows = await queryProjects(input => queryNotes.call(send, input), "projects")
const list = await queryProjects(input => queryNotes.call(send, input), "projects", "list")
```

Projects owns directory reads, lifecycle diagnosis and workflow rules. The SDK exports none of them, so it builds without Projects. Use `"list"` for the main directory. It selects display fields without requesting lifecycle diagnosis. The console separately reads folder status definitions and the workspace project index for lifecycle sheets, alternate front notes and projects elsewhere. Offline devices can use their mirror.

The default controller view uses the existing folder query with `diagnose: true` to request a read-only assessment of each visible lifecycle. It preserves each row’s `noteId`, path, selected properties and optional `diagnosis`. The caller checks project IDs against the workspace’s current and previous labels. No action runs when the directory opens.

The helper reads up to 100 rows per page using the default operation budget. The controller shares the larger two-projection budget with a single workspace index read, counting every returned row before filtering. An individual project covered by the folder query needs no workspace index call. Only `incomplete_properties` permits replacing the folder result with a visibly partial index result. A refusal or budget error stops the read. An invalid page or persistent error rejects the whole read. Show the error and offer a retry. For MCP, pass each input to `queryNotes.mcp(input)`, return the successful page from `structuredContent` and throw on errors.

### Workspace indexes and installed apps

Declare a workspace index in the app manifest. The gateway and workspace
object both resolve the declaration from the bundled catalog. A caller can
request only the app ID, index ID and version. No per-app reader is required.

```js
const alerts = {
  id: "alerts", version: 1, scope: "workspace",
  where: { field: "priority", op: "equals", value: "urgent" },
  fields: ["title", "status"],
  orderBy: { field: "updatedAt", direction: "desc" },
  include: [],
};
```

Use `present` to match a non-null property, `equals` to match a string
without coercion, or `workspaceId` on `id` for a numbered ID under the
current or a previous workspace prefix. Project up to 32 named properties
or use `["*"]` for the folder listing's full cached metadata. Order by
`path` or `updatedAt` in either direction. Ties use ascending path.
`include: ["lifecycle"]` requests the current visible sheet where known.
A workspace index requires `notes.read` and cannot act as a local folder
view. Increment its version when changing its contract.

```js
import { workspaceIndex } from "@context/sdk/workspaceIndex.js";
import { projectsApp } from "@context/projects/manifest.js";

const directory = workspaceIndex(projectsApp, "workspace");
const notes = await directory.read(send);
```

The signed-in host supplies `send(path, request)` and returns `{ status, body }`.
One settings read checks installation before discovery. Selection and
projection share one synchronous object request and its
[database budget](../../docs/decisions/observability/call-counts.md).
The gateway rechecks visibility of each note and sheet. A complete snapshot
fits in 2,000 rows and 3 MiB including the envelope. Treat refusal, overload,
version mismatch and incomplete answers as errors. A null result means the
host or workspace lacks this transport.

The numbered ID selector reuses existing indexed data. Additional property
selectors share durable change tracking, with up to 16 distinct predicates
per catalog. A changed selector set rebuilds from cached facts in batches
of up to 128 keys per request. Until complete, it withholds the entire
answer. Retry later. A warm request fetches the selected notes’ cached metadata
in batches of up to 32 after checking candidate visibility.

Projects is bundled and off until an owner turns it on. Turning it off hides the folder views,
workspace index and declared MCP tools. It preserves files, settings, prior
tool opt-outs and save-time integrity checks. Reinstall checks the saved
schema and index versions. An incompatible version requires a migration
before enablement. Opening a list never assigns IDs. An owner can explicitly
run `project_ids` and continue with its returned cursor. See
[project IDs](../../docs/decisions/app-and-console/project-ids.md).

## Edit a property

```ts
import { propertyEdit } from "@context/sdk"

const changes = [["status", "done"]] as const
const draft = propertyEdit.apply(markdown, changes) // check for .error before saving
const tool = propertyEdit.mcp("projects/site/about.md", etag, changes)
```

List cells use the workspace note ID from the selected row. Pass it through every read, retry and conditional save. The path supplies the current location and permissions. A front matter `id` is editable data. A content version can match a different note. If the row lacks an ID or the note moved, refresh the list. MCP clients must pass the complete etag returned by the read, including the workspace and note ID.

Both transports use the workspace Durable Object to check the ID, path and version together at commit. If it cannot serve the edit, the save stops. A conditional bucket write alone cannot make that guarantee. A single retry can preserve unrelated changes to the same collaborative document. Bulk folder commands, task moves, Undo and ordinary offline text edits keep their existing behavior. MCP clients can submit the following to the existing `write` tool after reading the full note.

```json
{
  "action": "save",
  "path": "projects/site/about.md",
  "expected_etag": "<version from read>",
  "args": { "properties": [{ "key": "status", "value": "done" }] }
}
```

MCP can patch 1–32 top-level properties in one request. A list requires a full list replacement, including `[]` to empty one. Cell menus and board drops only change scalar values. Text, flat word lists and null (remove) use the same grammar in both clients. Re-read on conflict. Use Share for visibility and edit the page itself to publish a folder. IDs, automatic timestamps, encryption markers, commented or complex values, three-dot front matter endings, encrypted notes and patches mixed with other edits are refused. Structured edits require storage with conditional writes. Existing whole-note writes still work on older providers.

A property patch changes only the requested fields. The app sends composed Markdown. Both app transports verify it with `propertyEdit.matchesCell(before, after)`, replaying one permitted scalar edit and comparing the complete result. An MCP request uses the supplied patch. A required signature or repair that would change other text stops the save. Edit that note directly.

Selected changes advance the stored version and workspace metadata. They leave Markdown dates, blank project IDs, owners and position numbers alone. Ordinary whole-note saves keep their usual date and numbering rules.

Markdown is authoritative. In a workspace Durable Object, a changed note and its SQLite properties and links commit together. When the tree path arrives after the body, the stored version remains stale until a read can resolve relative links. Saves over 1 MiB clear both cached records for lazy repair. Reads keep the existing visibility checks and size limits. No direct SQL edits, new database or folder migration are required. Folder queries use these facts directly. Folder schemas remain optional design work.

## Add an operation

1. Export the descriptor, its TypeScript types and the defined action. Use `defineAction` from `index.js`. The chart in `scripts/sdk.test.mjs` illustrates a route declaration. Its live migration is separate. Keep gateway descriptors loadable without package installation. Give the action a stable ID, input fields, path and MCP family, action and tool. A human-only step needs a handoff and a matching workaround in the [capability contract](../../docs/decisions/texting-assistant/capabilities.md).
2. Wire the authenticated route and MCP handler to the same operation. Import the descriptor in the schema. Regenerate the catalog with `node scripts/tex-tool-catalog.mjs --write`. Call the SDK from the app. For a local draft, share the pure transform as in `propertyEdit.js`.
3. Register the definition and client invocation in `scripts/sdk-guard.mjs`. Remove only the entries migrated from `scripts/sdk-legacy.json`. Shared transports may still serve older operations. Test matching results, denials and compatibility through both real paths.
4. Run `pnpm sdk:report` (or `node scripts/sdk-guard.mjs --json`) and `pnpm check`. The merge check compares the legacy list and changed clients with the Git base.

The report names SDK operations, human handoffs and remaining gateway entries. Legacy entries include routes, tool names, action selectors and write fields. They overlap, so a percentage would mislead. The guard checks registered routes, MCP actions, enumerated action/op selectors and the declared app calls. It flags new direct fetches, data-sync calls, common Convex calls and literal action requests in the app directories. Review custom wrappers, dynamic dispatch and local-only behavior by hand. A matching name alone cannot prove equivalent behavior.

### Project workflows

A project keeps its accountable builder in about.md. New lifecycle.csv sheets use
the following header. Existing sequential sheets keep their original behavior.

```csv
id,step,type,assignee,estimate_min:number,state,depends_on,blocked_by,done_when,instructions,evidence
concept,Choose a concept,work,builder,20,ready,,,Concept recorded,Write a short brief,
venue,Choose venue,work,builder,30,pending,concept,,Two available options,Compare quotes,
budget,Approve spending,decision,@sam,5,pending,venue,,Written decision,Confirm the maximum,
```

List all prerequisite IDs in one comma-separated cell. Empty means independent.
Done and explicitly skipped prerequisites release their dependents. Use stable IDs.
Use pending or ready for unclaimed work, active only during execution, waiting for a
request already sent, blocked with a specific obstacle in blocked_by, and failed
for unmet criteria. Record evidence when done. A cancelled dependency stays closed
and cannot authorize work. Keep a decision separate from the work it authorizes.
Use review with subagent: followed by a position slug for an independent check.
Delegate work through the builder. Finish upon evidenced delivery. Monitor operations separately.

An authenticated gateway transition appends an event to activity.csv when visibility
matches. It is a separate conditional save. Check for a missing event after a write
failure. Unmeasured effort and unknown run IDs remain empty. Existing projects import
as snapshots. Never treat time between events as measured active effort.

### Interactions

Use `createInteractions(send)` with a signed-in JSON transport for `/files/mail`. The methods return the gateway response. Use `pending()` to read outstanding requests and `history(thread)` for context. Use `ask`, `answer`, `update` and `accept` for turns. Use `mailLater`, `mailArchive` and `mailBringBack` from `@context/sdk/operations` to put whole topics aside for the reader alone; each has `call(send, { threads })` for the app and `mcp({ note, thread })` for `manage mail_pins`. Pass `shown`, when the last message on screen was sent for each thread in milliseconds, and one with newer mail stays where it is. Existing clients can use `interactionRequest` directly to build the same requests.

`interactionOf(row)` projects a pending mail, comment, project or lifecycle record without creating another task. Keep its ID and original source when responding. An ask needs an answer. A completed answer awaits acceptance. Updates create no obligation. The gateway checks access and determines which actions are available. An inferred expectation describes the request and never grants permission.
