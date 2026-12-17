# Built-in folders are found by their job, not their name

## A folder's job lives on its row, so the folder can be renamed, moved and nested

*Decided by the owner, 2026-10-18* (leadership weekly of 2026-10-17, "mark
system folders so agents can find them"; boards 1-9 in the project file
`meeting-2026-10-17/system-folders/`). Replaces the 2026-10-08 rule that the
five main folders cannot be renamed or moved, and the 2026-10-13 rule that a
built-in folder's emoji can be changed
([custom-emoji](./custom-emoji.md#built-in-folders-have-a-default-emoji-and-notes-can-have-one)).

**Why.** People wanted to call their Inbox "Capture", nest Projects inside
"Work" and drop the numbers in front of folder names, and every system prompt,
`archive_note`, email, meetings and Tex had found the built-in folders by
their names. The icon alone could not be the flag: an agent has to be able to
find the folder by something stored, in the owner's words "an actual thing
identifying it as a special system thing, using the original names".

**What it is.**

- **`role` on the folder's tree row** (`nodes.role`), holding the job's
  original name: `inbox`, `projects`, `areas`, `resources`, `archive`,
  `clients`, `teams`, `products`, `website`, `meetings` (`ROW_ROLES`,
  `packages/shared/src/folderRoles.cjs`). A row takes its job when it is made
  at the root under a job's name and no folder does that job yet, before its
  first move when its name still says the job (rows older than the field), and
  for the meetings folder when it sits where the meetings setting points
  (`apps/convex/functions/lib/nodes/folderJobs.ts`). Moves keep row ids, so the
  job goes wherever the folder goes. It is never cleared.
- **Finding a folder by job** reads the rows first and names second:
  `folderJobs` gives each job the row that carries it, and a job no row
  carries to the root folder named for it (`0-inbox`, `Projects`).
- **A default name reaches the folder doing the job** (`jobPath`,
  `canonicalJobPath`). `0-inbox/memories/a.md` is `Capture/memories/a.md` once
  the Inbox is called Capture. Only the first segment is read, and a root
  folder that really has the name always wins. It is applied where a path
  becomes a row in a keyed workspace, the id layer's lookup, adopt, record and
  remove (`functions/noteIdsKeyed.ts`), so every writer that names a built-in
  folder by its default name (email, Google, meetings, memories, sessions,
  conflict copies) and every AI client that guesses `0-inbox/` keeps landing
  in the real folder without each being changed. A team-scope reader asking
  by the old name is judged at that name, which no rule names, so it reads as
  private: the alias never widens what anyone sees.
- **Settings that name a folder follow its moves** (`settingsFollow.ts`): the
  meetings folder, the email-in target folder, each Google service's folder.
- **What may happen to a built-in folder** (`assertNotProtectedFolder`): in a
  keyed workspace the five main ones can be renamed, moved and nested like any
  folder; they can never be archived, trashed or deleted. Elsewhere the old
  lock stands, since writers there still name them by path. The Website folder
  moves on the same terms since 2026-10-21: its site keeps naming pages
  `website/...` and reads them wherever the folder is
  ([nested-folder](../websites/nested-folder.md)).
  Extras can be removed. A new root folder under a job's name, while another
  folder does that job, is refused as a twin naming that folder.
- **Order is a row field** (`nodes.order`), set by Move up, Move down and
  dragging (`functions/folderOrder.ts`, steps of ten). Without one, folders
  draw by job (Inbox, Projects, Areas, Resources, extras, Website, own folders,
  Archive last) and then by name (`compareListingEntries`). The numbers in
  front of names stop being needed to sort. Every surface that lists folders
  draws by that one comparator, the phone's Folders page included
  (`homeModel.ts`), so the sidebar and the phone never disagree.
- **Dragging in the sidebar tree** (`apps/mobile/features/console/files/treeDrop.ts`):
  the top or bottom quarter of a folder row drops above or below it, with an
  insertion line, and the middle into it, with the wash. Between siblings is
  a reorder of that level; between rows of another level is a move there,
  then the order with the folder where it was dropped, sent only once the
  move has landed. Website is dragged like the rest (2026-10-21). Several
  rows at once only nest. Since 2026-11-04 notes are dragged too, and a drop
  between rows puts the folder in custom order
  ([folder-sort](./folder-sort.md)).
- **Built-in folders draw a hand-drawn icon in Tex blue (in the text colour
  when nested inside another folder, owner 2026-10-26), and nobody can change
  it** for now: the app draws the job's icon over any emoji a row holds and
  offers no way to set one on a built-in folder. The owner may later offer a
  set to pick from. The icon follows the job, so Projects always looks like
  Projects.
- **Agents are told** which folder does which job in `orient`'s "System
  folders" lines, one per folder this connection can see: its path now,
  wherever it is nested, whether it is needed (the five main ones), made
  when used (Tex, Website, Meetings) or optional, and one line on what it is for (`apps/mcp/src/orient/systemFolders.js`,
  owner 2026-10-18). A required one the connection cannot find is said as not
  found by this connection, never as absent. The paths are read from the rows
  (`ask: "jobs"` on `/gateway/tree/facts`), and `archive_note` archives into
  the folder doing the Archive's job.

**Known limits.** A built-in folder of any size can be renamed or moved: a
keyed folder over `ROW_MOVE_MAX` (500) rows moves in pages, reading as one
folder at its new name while it does
([notes-by-id](../storage-and-credentials/notes-by-id.md#moves-in-a-keyed-workspace-are-row-changes),
2026-10-18). For the few seconds a big move takes, a setting or share changed
by the folder's new name on a note not yet moved is refused as not found, and
one asked for again lands. Links inside notes are not rewritten by a keyed
move; a link through a built-in folder's default name still resolves through
`canonicalJobPath`, and other links through the forwarding ledger. Where links
are rewritten (a move in a workspace not yet keyed), only the notes the tree's
link facts name are read, so the size of the workspace does not matter
([links-and-routing](./links-and-routing.md)).

What a "simplification" would cost: finding a built-in folder by its name
again breaks every writer and agent the first time somebody renames one, and
dropping the default-name rule makes each writer recreate `0-inbox` beside a
renamed Inbox. `apps/convex/__tests__/nodes/folderJobs.test.ts` and
`apps/mcp/test/folderRoles.test.mjs` fail if either goes.

## A person, or an AI client, says which folder does a job

Decided by the owner, 2026-10-18, picking every board of "Built-in folder
jobs": an imported vault (`00 Inbox`, `Work/Projects`, `Reference`) names its
folders its own way, so a job can no longer come from a root name alone.

- **Three groups, one list** (`packages/shared/src/folderJobInfo.cjs`, read by
  Settings, the import picker, `orient` and `folder_job` alike): *needed* —
  Inbox, Projects, Areas, Resources, Archive, one each, which can be handed to
  another folder and never taken away; *made when used* — Tex, Website,
  Data and Bots;
  *optional* — Clients, Teams, Products, which can be taken away. The list is
  fixed: there are no made-up jobs; a folder of a person's own kind explains
  itself in its `about.md`.
- **Giving a job moves nothing** (`builtInFolders.setJob`, owner only, as a
  job decides where everybody's mail and meetings land). The named folder's
  row takes the job, and the folder that did it keeps its notes but holds
  `role: "none"` (`NO_JOB`), so its name never claims the job back. Archive
  stays at the top; Website's job stays with its own folder, which can be
  moved and renamed instead; a folder already doing
  another job is refused. `lib/nodes/folderJobSettings.ts` `decideJobChange`
  is the whole rule.
- **Guesses after an import** (`guessFolderJobs`): a folder at most three
  deep whose name says a job, its own word before another word for it
  (Reference for Resources, Archives for Archive), shallower first, with the
  reason shown. A folder a person said does no job is never guessed.
- **Tex is a job.** Tex's folder can be nested anywhere; Tex keeps reading and
  writing `tex/...`, carried to the real folder by `canonicalJobPath`. Routines
  live in Tex's folder (`tex/routines/`), so Routines is part of Tex's line,
  not a job of its own; the routine scan lists them where Tex's folder is and
  rows keep naming them `tex/routines/...`. Housekeeping leaves Tex's and the
  website's folders alone wherever they are.
- **The Inbox's own folders** (Calendar, Contacts, Email, Forms, Google Chat,
  iMessage, Meetings, Memories, Sessions) are one line under Inbox, not a line
  each. Context files into them by name, so they are never renamed or moved
  (`assertNotProtectedFolder`, the gateway's `protectedFolderRefusal`); they
  can be trashed, and a person adds notes and folders beside them. Meetings
  keeps its row job internally and is said on the Inbox's line.
- **Tex's own folders** (attention, dreams, heartbeat, housekeeping, routines,
  skills, transcripts) are kept the same way inside Tex's folder, wherever it
  is nested, and said on Tex's line (owner, 2026-10-21;
  [custom-emoji](./custom-emoji.md#the-picker-opens-on-contexts-own-hundred-icons)).
- **Data is a job** (2026-11-24, the data sources plan, stage A; boards
  `data-sources-artboards` 01 and 13). A shared workspace's data sources,
  one subfolder of plain CSV sheets each, and its metrics, one note each in
  `data/metrics/`, live in the folder doing the Data job, made the first time
  a source or metric is added: the sidebar's **+ → Data source…** ("Makes a
  data folder the first time"), offered to an owner or editor of a personal
  or shared workspace (since 2026-11-29, so a brand-new workspace can make
  one), makes
  `data/` and `data/metrics/` and opens it (`features/console/files/dataSource.ts`).
  It is drawn between Areas and Resources with a database icon, can be
  renamed, nested and given to another folder like Tex's, and a writer naming
  `data/...` lands in it wherever it is (`canonicalJobPath`). Its own
  `metrics` is kept like Tex's own folders (`DATA_PARTS`). A folder an import
  calls `data` is never guessed as it: the word is too common. Since stage B
  the folder opens as the Data page, each subfolder as its source's page and
  `metrics/` as the metrics page, picked by job (`dataFolderNow`) and never
  by name (`features/console/files/data/DataFolderPage.tsx`;
  [data-and-metrics](../data-and-metrics.md#what-stage-b-draws-and-what-it-leaves-out)).
- **Bots is a job** (2026-11-26, the owner: "update bots folder logo", after
  "top level bots yes" put one folder per bot beside the Areas folder,
  [area-routines](./area-routines.md)). The folder doing it holds
  `<bot>/about.md` (the bot's card) and `<bot>/mail/`, and is made the first
  time a bot is added. It draws right after Areas with a robot-head icon in
  the built-in folders' blue, and a root folder named `bots` that no row
  claims is it, as for Data. It can be renamed and nested; the app and the
  gateway still name it `bots` at the top of the workspace, so a renamed one is
  not yet followed there. Moving or nesting the Areas folder leaves it there
  (2026-12-17: Areas moved under `organization/`, and a bots-beside-Areas rule
  sent every card lookup to an empty `organization/bots`, stopping every
  managed bot). It is never guessed for an import: no synonyms.
- **AI clients** use `manage` action `folder_job` `{ job, path | remove }`, a
  row over `apply_layout`, through the same `giveJob` the app's Settings uses.

What a "simplification" would cost: dropping `NO_JOB` makes a root `Projects`
the person said is not their Projects folder take the job back the moment the
other folder moves; letting an editor change jobs lets a member redirect the
owner's mail. `apps/convex/__tests__/nodes/folderJobSettings.test.ts`,
`apps/convex/__tests__/routinesTexRoot.test.ts`,
`apps/mcp/test/workspaceSetup.test.mjs` and
`apps/mcp/test/orientSystemFolders.test.mjs` fail if either goes.

## Archive keeps the workspace's shape

Decided by the owner, 2026-10-18 ("yes to all" on the archive-mirror boards,
taking boards 6, 7 and 10 as recommended): a
project archived from `Projects/launch` lands at `Archive/Projects/launch`,
beside every project archived before it, and no longer under a folder named
for the millisecond (`Archive/2026-10-15T22-16-49-545Z/...`).

- **One destination rule** (`packages/shared/src/archiveMirror.cjs`
  `archiveDestination`), used by the console's archive
  (`lib/fileOps/archiving.ts`), the gateway's `archive_note` and the
  restore path (`restoreTarget`, which still reads a leading date folder on
  an old archive).
- **Nothing is overwritten.** A folder whose name is already in Archive is
  merged into; a note whose name is taken arrives numbered, `plan (2).md`
  (`mergeInto`, `firstFreePath`). Numbering can say a same-named note the
  caller cannot see exists in Archive, the same disclosure the date folder's
  suffix made.
- **Built-in folders have marked twins.** The folder in Archive standing for
  a built-in one (`Archive/Projects`) carries `nodes.archiveOf`, the job's
  original name, set when something is archived into it
  (`lib/nodes/archiveTwins.ts`). When the built-in folder is renamed or moved,
  its twin moves the same way inside Archive, keeping its id (folder onto
  folder merges; `lib/nodes/archiveFollow.ts`, run after the keyed move at the
  owner's clearance, its files added to the move's answer so links follow).
  An ordinary folder renamed after its things were archived keeps its old
  name in Archive. The app draws a twin as its job's drawing in grey with a
  small Archive badge, and offers it neither Restore nor Archive.
- **Archive stays at the top level** and can be renamed, never nested
  (`archive_stays`); **a built-in folder, or a folder holding one, never goes
  into Archive** (`built_in_archived`); what is inside them can.
- **A one-time tidy** (`functions/archiveTidy.ts`, hourly over keyed
  workspaces) empties each old date folder into the matching place, one date
  folder a pass, merging and numbering the same way. Nothing is deleted.

What a "simplification" would cost: dropping the twin follow strands a
renamed Projects' archived projects under the old name, so Restore puts them
back into a folder that no longer exists; letting a built-in folder into
Archive archives everybody's mail. `apps/convex/__tests__/nodes/archiveMirror.test.ts`,
`apps/convex/__tests__/files/archiveTidy.test.ts`,
`apps/mcp/test/archiveMirror.test.mjs` and
`apps/mcp/test/archiveNoteMirror.test.mjs` fail if either goes.

## Built-in folders have no number in front

*Decided by the owner, 2026-10-21* ("need to get rid of the 1- 2- prefixes
we've been putting on folders, need to run a migration and make sure it
doesn't break anything and then also make sure that when we set up new
workspaces we aren't adding that").

**What it is.**

- **New workspaces** are laid out as `inbox`, `projects`, `areas`,
  `resources` and `archive` (plus `clients`, `teams` and `products` for the
  kinds that add them): `DEFAULT_FOLDER` in
  `packages/shared/src/folderRoles.cjs`, which the scaffold, the presets, the
  onboarding layout, the default email-in, meetings and memory folders, and the
  capture paths of email, iMessage, Google Chat, calendar and contacts all
  read. The console already showed these folders without their numbers
  (`withoutSortPrefix`), so nothing a person sees changes.
- **Existing workspaces** are renamed once by `functions/folderNumbers:run`
  from the `Folder names without numbers` workflow (`dry_run` first), as the
  console's rename at the owner's clearance: rows, ids, rules and jobs are
  kept, Archive twins and the settings naming the folder follow. A folder
  whose plain name a sibling already has is left alone and counted, an
  unkeyed workspace is left alone (its rename would be a byte move), and only
  root folders and folders doing a job are renamed — a numbered folder deeper
  down is somebody's own.
- **Old spellings keep working.** A job's name still matches with any number
  in front (`folderRole`), so a writer that names `0-inbox/...` — an older
  desktop app, a saved prompt, a link — lands in the folder doing the Inbox
  job (`canonicalJobPath`), and the readers that parse capture paths
  (`asInboxKey`, `isMeetingNotePath`, contact lookups) accept both. The
  unauthenticated preview's guessable paths list both spellings
  (`PRODUCT_MANDATED_PATHS`).
- **Unkeyed workspaces are carried too** (found by the staging dry run,
  where every workspace was unkeyed): the credential barrier's job lens
  (`lib/filesFns/jobLens.ts`) carries a read, write, listing or new folder
  under a job's default name to the folder doing the job before anything
  else reads the path, and the gateway's own Inbox writers (remember, the
  capture route, the session fallback) ask the tree for the Inbox first
  (`inboxPath`). Without it an unkeyed write to `inbox/...` beside `0-inbox`
  was refused as a twin, and the memory or capture was lost.

**What a "simplification" costs.** Dropping the old spellings from the
readers breaks every workspace not yet renamed and every client still
writing them; renaming without the twin check merges two folders. The tests
that fail: `apps/convex/__tests__/nodes/folderNumbers.test.ts`,
`packages/communications/test/paths.test.mjs` (legacy section) and
`apps/mcp/test/folderRoles.test.mjs`.
