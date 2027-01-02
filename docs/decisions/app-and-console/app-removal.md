# Context builds without an optional app

SUPA-542, 2026-12-30. Seyi: "Make package removal a continuous CI test from the
beginning." An app is a package under `packages/` that a workspace can install.
Projects is the first. Having a manifest does not make it independent: on this
date the gateway, the console and the SDK itself all failed to build without
`packages/projects`.

- **The SDK names no app.** It once re-exported `queryProjects`,
  `diagnoseProject` and `workflow` for older callers. Nothing used them, and
  they made the SDK need Projects. Import those from `@context/projects`.
- **The list of shared files that need an app only shrinks.**
  `scripts/sdk-app-removal.json` names them. A new one fails the check, and so
  does leaving a file on the list after it stops needing the app.
- **The check really takes the app away.** `scripts/sdkAppRemoval.test.mjs`
  loads the SDK and bundles the gateway with the package missing. Whatever
  breaks in the gateway must be on the list or register the app. Projects is
  taken out whole, its folder in the gateway and its registrations included, and
  nothing at all may still need it. It runs in
  `pnpm check` with the other SDK tests, and again on main after each merge,
  because two changes that each pass can break it together.

- **An app's words in the Tex contract leave with it.** Its actions, and how a
  call becomes one, are in its own package (`actions.cjs`, `contract.cjs`). Tex
  installs the contract without this repository, so `scripts/app-contracts.mjs`
  copies them into `texContract/apps/`, and fast guards fail while a copy is out
  of date. `without-app.mjs` writes the copies again with the app gone.
  Fails in `scripts/sdkAppContracts.test.mjs`.

- **An index change needs a declared upgrade.** A saved install names the index
  versions it was made with, and one no migration step accounts for is refused
  (`packages/sdk/installation.js`). The refusal is the safety check, so it
  stays; the step is how a release passes it. The upgrade touches the saved
  settings record and never a note, all of it or none of it.
  `scripts/sdk-app-releases.json` keeps every record a release saved, and each
  has to upgrade to the current one.

- **Off means an app adds nothing new, and takes nothing away.** With Projects
  off, a save hands out no ID, fills no owner, starts no lifecycle and closes no
  planning step. An existing ID is still kept, position numbers still go out,
  and approval and evidence checks still refuse. The hooks always run and ask
  `isOn` just before the optional part (`apps/mcp/src/apps/switch.js`), so a
  save reads the switch at most once and most saves never do. Settings that
  can't be read mean on.
- **Turning it back on repairs nothing by itself and loses nothing.** A project
  made while it was off is numbered on its next save or by `project_ids`. An ID
  typed while it was off stays as written, so a copied note can hold a second
  project's ID until the owner runs `project_ids`, which gives the copy its own
  where that is certain ([project-ids](./project-ids.md)). The next new number passes over up to 32 in
  a row that notes already hold, found in the ID index in the usual spellings
  (`ORBIT-2`, `orbit-2`, `Orbit-2`). Past that it gives none that time and
  carries on from there. The counter never goes down. The index can miss a
  number while it is first being built, or while about 2,000 changed notes wait
  for it; `project_ids` counts what slips by.
- **The workspace object is told which apps are off.** It runs an app's timed
  work and cannot read the switch, a file in the bucket. The console tells it
  when a switch changes, and the gateway tells it again when it reads the file
  for a tool list or, at most every ten minutes, behind an `orient`, which corrects a failed call and covers a
  workspace switched off before this (`apps/mcp/src/workspaceStore/appsOff.js`).
  It is told of apps that are on too, and keeps that. Until told, an app is at
  its default. With Projects off, stall alerts and the index
  reads behind them stop; who holds a project is still answered.
  Nobody is asked for a step, no bot is told of a project, and none is passed on (the owner, 2027-01-02: "it should
  remove the UI and stop the functionality of the app"). Each step asked before is let go as in a parked project,
  with the sheet as it is, and asked again from what the sheet says once Projects is on (`letGo` in `lifecycleAsks.js`). A step that
  fell due before Projects was turned back on never alerts; one already alerted still
  escalates.
- **An app may start off** (2026-12-31). `startsOff: true` in its presentation
  means off until a workspace's owner turns it on; its tools come on with it.
  Settings that can't be read still mean on. A connection that reaches several
  workspaces still lists the tools of an app nobody chose in its own, since the
  app may be on in another; the workspace a call names decides. **Projects starts off** (Dev2,
  2026-12-31: "turn projects off by default please").
- **Having the folder is not using the app** (Dev2, 2026-12-31: "24/111
  workspaces don't use the projects app, they use the project folder", and
  "im pretty sure supa is the only real workspace to keep the app on"). A
  projects folder and the numbers its projects were given come from the app
  having been on. So "on" was recorded before the change in @supa alone, and
  every other workspace starts off. Before another app that people use starts
  off, record "on" where its features are used, not where its folder exists.
- **An app imports only the SDK and shared helpers.** Never another app, the
  server or the console: an app that needs another asks through the SDK, and
  still works when the other is not installed. The same test checks every app
  package, tests included, and a new package with a `manifest.js` has to join it.
- **The web app is built with the package really gone.** `Full checks` runs
  `without-app.yml`: `scripts/without-app.mjs projects` deletes the package, its
  dependency, its tests in the console and its registrations, then the job
  installs, typechecks, exports the web app and opens the Projects folder and an
  ordinary one in a browser. Its red holds a deploy, or nobody would see it. It
  takes minutes, so a pull request gets the quick half: the import list in
  `sdkAppRemoval.test.mjs`, and `withoutApps.test.ts`, which draws both folders
  on the plain files.
- **Areas is taken out the same way** (2026-12-31, `without-app.mjs areas`),
  and its registration in the console goes as any app's does. Its screens are not all in
  its package yet, so its folders in the console go too, and the files that hand
  them over become plain ones (`handedOver`).
- **Organization is optional at build time.** In a disposable checkout, run
  `node scripts/without-app.mjs organization` before installing dependencies.
  Its folder shows the ordinary files and its rail button disappears.
  Context keeps the [approval and position rules](./organization-apart.md).
  Its switch in Settings does the same for one workspace.
- **The gateway also builds without Projects** (2026-12-31). The adapter in
  `apps/mcp/src/projects/` connects Projects to the gateway and leaves with it. So its files left the shrinking list, and what the
  folder takes from the gateway is a list of its own in `appFolders.test.mjs`,
  which only shrinks (51 files on this date). The adapter is not a second home:
  a rule Projects decides belongs in the package, and the ones still in the
  folder move there. The script leaves each file in `apps/bindings/` that registers the app as
  `export * from "../noApps.js"` and the rest as they are, and the same workflow bundles that gateway and
  runs ordinary tests on it.
- **One workspace's data goes through removal and back.**
  `apps/mcp/test/withoutProjects.test.mjs` uses Projects, puts a gateway without
  it over the same stored data, works there, and puts Projects back. Nothing is
  lost, the counter goes on, and no request asks for what isn't there: the List
  answers 409 `not_object`, its index 404 `unknown_index`. Unlike turning it off,
  nothing records when the app was gone. A bot's queue may meanwhile drop a step
  that waited on it, as it drops any old ask, so a gateway without the app marks
  that it ran, and Projects then reads every lifecycle again once
  (`noteIndex.js` `returned`). An ask to a person that they or its age closed
  meanwhile stays closed, and a project given to somebody else meanwhile tells
  them on its next save. A project copied meanwhile is named to
  the owner beside the one it was copied from, and neither changes.
- **Without the app, a registration file becomes its plain version.** Each names
  what the console calls (`folderViews`, `folderReads`) and not the app, so
  what is left of `bundledApps.ts` and `bundledScreens.ts` once the app's lines
  go can come from `noApps.ts` and `noScreens.ts`, and no page has to ask whether there is an app. A folder is
  then its ordinary files. To build your own console without Projects, run that
  script. The app builds, but its jest and lint do not run there: their settings
  and about fifteen style tests still list the package's folder.
- **One place per side names an app.** The server registers apps in
  `apps/mcp/src/apps/bindings/`, and the phone and web app in one list,
  `apps/mobile/features/console/plugins/bundledApps.ts`, with the packages
  declared in `apps/mobile/package.json`. The list's screens are beside it in
  `bundledScreens.ts`: the console reads the list when it opens, and one file
  would load every app's screens then. What an app draws over every page is in
  `bundledEverywhere.ts` (plain version: `noEverywhere.ts`). Those files are not on the shrinking
  list, because registering an app is their job. They hold wiring and no rules
  of any app. The script takes one app's lines out of both sides' files. In the
  gateway's an entry is found by its line, so a file that registers two apps
  gives each a line of its own (2026-12-31).
- **The console needs Projects nowhere else** (2026-12-30). Its screens moved
  whole into `packages/projects/screens`, so no console file is on the shrinking
  list. The rules its pages share are in `screens/logic`.
- **An app's screens are tested in its package**, `packages/projects/tests`, by
  the phone and web app's jest, which has the renderer. Tests that open Projects
  inside the console's real pages are in `apps/mobile/__tests__/apps/projects/`
  and go when the app goes, so that folder may name it.
- **Every app is on the list from the start, before it moves.** Meetings was
  listed before it had a manifest, so nothing new tied itself to it while
  Projects went first. Its list shows that the SDK still needs it by one
  remove: `packages/desktop-bridge` imports it, and the SDK's recording code
  imports the bridge.

Areas, Organization and the other apps that are still folders in the gateway
are kept apart by `apps/mcp/test/appFolders.test.mjs`
([gateway-app-folders](./gateway-app-folders.md)).

What it does not cover: Projects code that sits in shared folders without
importing the package (tables, the names of Projects' calls in the workspace
object's client), what its adapter still reaches inside the gateway, the
gateway's own tests about Projects, which stay behind and fail, and the phone bundle, which is built
from the same files as the web one but not exported without the app. Nor
does it stop an import that reaches past an app's entry file into its private
ones. An empty list is needed for independence and is not proof of it.

## What an app costs is measured before and after it moves

Seyi, 2026-12-30: "Measure database reads and writes before starting the
extraction and after each major change. Include background work, retries, index
maintenance and failed operations." `apps/mcp/test/projectCosts.workerd.test.mjs`
makes each call Projects has through the real gateway and counts every row the
workspace's database reads and writes for it. Each has a limit about a quarter
over what it cost before the move. A limit goes down when a step gets cheaper,
and up only with the reason in the same pull request.

With Projects turned off, a run of its stall alerts reads one row, from about
4,400. An edit costs the same as with it on, because it still keeps the
project's ID, its lifecycle's history and the index up to date.

## The whole life of an install is one test

`apps/mcp/test/projectsInstallLife.test.mjs` uses an install, turns it off,
creates, edits, copies, moves and deletes projects, and turns it on again,
through the Worker. It starts from a workspace where nobody has chosen, which is off, and from
every record in `scripts/sdk-app-releases.json`, so the oldest always skips the
most versions. Every word, ID and permission that was there has to stand, each
number has to be held once, and the list and the alerts have to match the notes.

Reversing the check lets a shared file import an app again, and nobody finds out until
somebody tries to ship without it.

## The Apps page in Settings

Dev2, 2026-12-30: "a page in settings where we can enable/disable these apps",
"not supporting obsidian apps". The switches were on the Plugins page, which
most workspaces never show, so nobody could find the one for Projects.

- **On everybody's list, in every workspace.** Every member can read it. Only an
  owner gets switches (the server refuses anybody else); a member reads On or
  Off.
- **Two groups, because they do different things.** An app's switch takes away
  its screens and automatic work for everyone. "What assistants can use" only
  decides what connected assistants can read or do. Meetings was in the second
  group until it became an app that can be turned off whole (2026-12-31;
  [what its switch does](../meetings/turned-off.md)).
- **Turning an app off asks first**, with the app's own `offMeans`: what stops
  and what stays. Turning one on, and every assistants switch, acts at once.
- **The page names no app.** Rows come from each app's presentation, so a new
  app appears with no change here.
- **A change that wasn't saved is said, and the switches stay.** They show what
  the workspace has, never what was pressed.

Obsidian plugins stay on the Plugins page, hidden as before. Held by
`apps/mobile/__tests__/appsPanel.test.ts`.
