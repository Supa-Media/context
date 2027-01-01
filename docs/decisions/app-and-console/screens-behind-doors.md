# Doors to the Organization and Mail screens

Under `apps/mobile/features/console/`, Organization keeps its screens in
`organization/` and Mail keeps its screens in `mail/`. The rest of the app
imports through `appDoors/organization/` or `appDoors/mail/`. Tests and
`features/e2e/` fixtures can still import the screens directly.

A door is a file that only re-exports named values and types from its own
app. This gives a build one place to change what an app offers. Keep each
door small. Importing one value can load every module the door re-exports
at runtime.

Only `files/workspaceViews.ts` imports each app's `opened.ts`. With code
splitting on, the full views load with the workspace views. Putting them
beside the route helpers would load those screens at startup just to read
a URL.

Both apps still rely on the rest of the console. `scripts/sdkScreenDoors.test.mjs`
sets these limits, excluding `features/design/` from the import counts.

| App | Files loaded at startup | Imports from the rest of the app |
|---|---:|---:|
| Organization | 15 | 185 |
| Mail | 26 | 269 |

The [folder crossing check](./areas-apart.md) counts direct imports. It
stops at a door without following its re-exports. Organization still uses
Mail's `useEscape` through `appDoors/mail/escape.ts`, even though those two
imports have left the list of direct crossings.
