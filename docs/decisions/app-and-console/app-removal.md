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
  loads the SDK and bundles the gateway with the package missing. What breaks
  in the gateway must be exactly the listed files, so an empty list means a
  clean build. It runs in `pnpm check` with the other SDK tests.

- **An index change needs a declared upgrade.** A saved install names the index
  versions it was made with, and one no migration step accounts for is refused
  (`packages/sdk/installation.js`). The refusal is the safety check, so it
  stays; the step is how a release passes it. The upgrade touches the saved
  settings record and never a note, all of it or none of it.
  `scripts/sdk-app-releases.json` keeps every record a release saved, and each
  has to upgrade to the current one.

What it does not cover: Projects code that sits in shared folders without
importing the package (screens, tables, the gateway's `projects` folder), and
the web and phone bundles, which only the import list stands for. An empty list
is needed for independence and is not proof of it.

## What an app costs is measured before and after it moves

Seyi, 2026-12-30: "Measure database reads and writes before starting the
extraction and after each major change. Include background work, retries, index
maintenance and failed operations." `apps/mcp/test/projectCosts.workerd.test.mjs`
makes each call Projects has through the real gateway and counts every row the
workspace's database reads and writes for it. Each has a limit about a quarter
over what it cost before the move. A limit goes down when a step gets cheaper,
and up only with the reason in the same pull request.

Known on that date, for the parts that follow: with Projects turned off, its
stall alerts and index upkeep still run, and an edit costs the same as with it
on.

Reversing the check lets a shared file import an app again, and nobody finds out until
somebody tries to ship without it.
