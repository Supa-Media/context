# Doors to the Organization, Mail and Bots screens

Organization's screens are in `packages/organization/screens/`, Mail's in
`packages/mail/screens/` and Bots' in `packages/bots/screens/`. The rest of
the app imports them through `apps/mobile/features/console/appDoors/<app>/`.
Tests and `features/e2e/` fixtures can still import the screens directly.

A door is a file that only re-exports named values and types from its own
app. This gives a build one place to change what an app offers. Keep each
door small. Importing one value can load every module the door re-exports
at runtime.

Only `files/workspaceViews.ts` imports each app's `opened.ts`. With code
splitting on, the full views load with the workspace views. Putting them
beside the route helpers would load those screens at startup just to read
a URL.

## What each app asks the console for

These screens import shared controls from `@context/sdk/screens`, as every
app's do ([app screens](./app-screens.md)), and everything else through
`@context/<app>/host/<name>`. The package holds what it expects,
`packages/<app>/host/<name>.d.ts`, and the console supplies the code in
`features/console/appHosts/<app>/<name>.ts`. `apps/mobile/sdkHost.js` finds
those files, so a new one needs no list. Where nobody supplies one, the
package's own file throws.

`start` holds everything the first screens need, and is the only one loaded
before a page opens. A value read at startup must not share a file with one
that isn't, or startup loads both. The big views load through the console's
own `loadWorkspaceViews`: a second `import()` of them puts them all in the
first load.

A contract is written in the app's own words: what its screens use and no
more. Each `appHosts` file ends with a `Fits` line, where the typecheck shows
that the console's code can stand in for it, and `features/console/appHostsFit.ts`
holds the contract to every prop the console's components need. Mail's are
done. `STILL_BORROWS` and `STILL_TAKES` in
`apps/mobile/__tests__/appBoundary.test.ts` list what is left for the others,
and only get shorter. When both are empty, the packages stand alone.

`scripts/sdkScreenDoors.test.mjs` sets these limits, excluding
`features/design/`.

| App | Files loaded at startup | Console files it is handed |
|---|---:|---:|
| Organization | 15 | 75 |
| Mail | 26 | 114 |
| Bots | 5 | 51 |

What asks the gateway for a bot's runs stays in the console, in
`features/console/botServer/`, because the console hands it to the pages.

The [folder crossing check](./areas-apart.md) counts an app's doors and
its `appHosts` files as the app's own, so Organization using Mail's `useEscape` through
`appDoors/mail/escape.ts` is still a listed crossing.
