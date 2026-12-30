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

What it does not cover: Projects code that sits in shared folders without
importing the package (screens, tables, the gateway's `projects` folder), and
the web and phone bundles, which only the import list stands for. An empty list
is needed for independence and is not proof of it.

Reversing it lets a shared file import an app again, and nobody finds out until
somebody tries to ship without it.
