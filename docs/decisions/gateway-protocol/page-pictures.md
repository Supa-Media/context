# Gateway protocol: a picture of an app page

## An AI connection gets a PNG of any app page by opening the real app as its person, for a minute

Asked for by the owner on 2026-11-29: "a render page tool that just returns a PNG of whatever page we have", so an
agent can show the map, a project's board or an area's chart without the person opening Context. It is `fetch` with
`args: { render: true, width? }` on a note or folder path, or on `map:`, `mail:` and `home:` (`apps/mcp/src/tools/
renderPage.js`): an argument, not a tool ([six tools that never change](./six-tools.md)).

**The picture is the real app, signed in as the person** (picked by the owner over redrawing pages from data, the
same day). Redrawing means a picture-only copy of every page, kept in step forever, and none for the apps people will
build; the real app is every page at once. Cloudflare's browser holds it open about ten seconds.

How it stays narrow:

- **Only a connection that already sees what the app shows.** The control plane mints a pass only for a live grant
  of one of the person's own AI connections with `context:private`, covering the workspace
  (`apps/convex/functions/renderPasses.ts` `mayRender`). Never Context's own clients (`context_*`: Tex, a group chat,
  routines, runs), whose reach is narrower than the app's.
- **The pass is a credential and is handled as one.** 256 bits, one minute, spent once by the `render-pass` sign-in
  provider, only its hash kept. It goes control plane → gateway → page-picture browser (`infra/site-shots`
  `/app-shot`) → the app's `/render` page, by service binding and by script set on the app's own top page; never in
  a URL, a log, or the answer to the caller. 60 an hour per person.
- **The session it makes does not outlive the picture.** The browser signs out after the shot and closes its
  context; three minutes later the control plane deletes any session of that person begun in the pass's few seconds
  (`purgeSession`).
- **The browser stays on the app, and the page is ours.** The app path is built in the gateway from the workspace
  name the control plane answers and a checked note path: the console with `?note=` or `?map=1`, or Agent Mail's `/mail/<workspace>`, never a
  settings or vault address and never one the caller wrote. A navigation off the app's origin is stopped.
- **`/render` goes on to the page by a real page load.** The router's jump right after sign-in drops the query, so
  every picture showed the workspace's front page (measured in production, 2026-11-29; the same defect
  `features/auth/landing.ts` records). The loaded page says `shown` itself (`RenderLanding`), only where the
  browser's marker is, once signed in.

What a simplification would cost: minting the pass for any grant gives a Tex group chat or a team-only connection a
look at the person's private notes; putting the pass in the `/render` URL puts a sign-in in browser history and logs.
`apps/convex/__tests__/renderPasses.test.ts`, `infra/site-shots/src/appShot.test.ts` and
`apps/mcp/test/renderPage.test.mjs` fail if either is undone.

Known gap: the open note's live-typing room sees the person join for the picture's seconds.
