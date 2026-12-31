# A public page is sent finished, without the app

Decided by Dev2, Dec 31 2026: "after publishing shouldn't hosted sites go directly to their published files?" A
published page used to arrive as an empty document that loaded the whole app (about 2 MB compressed) to draw a page
of text. The router now sends the page itself (`infra/router/src/finishedPage.ts`).

- **Drawn at the edge, not stored at Publish.** The router draws the HTML from the same `/site/page` answer the app
  draws from, and with the same code (`packages/shared/src/siteDesign/pageHtml.ts`), so the two cannot look different.
  HTML files written at Publish would be a second copy of a page's words that every restriction has to find and delete.
- **Only a page anyone can see, with the site's own design.** Members-only pages, forms, parts chosen by the address
  (`data-context-if`, `data-context-param`), short links and pages with the default look still open in the app. So does
  every page on context.lc of a site with a members-only part: people are signed in there and may be shown more.
- **A copy is kept a day and served only while recently checked.** A page is served from a copy that was made or checked
  in the last five minutes. After that the router first asks `/site/page` with `check: true`, which makes every decision
  again, reads the live note, and draws nothing. So a page taken back with no signal is gone within five minutes, as
  before, and at once when the site's revision moves. A linked note, list or picture narrowed with no signal can be
  shown on one more visit; that visit makes the copy again, and a copy that could not be made again is not served
  twice. The one exception is as before: while the site's look cannot be read, the copy made under the same revision stays. HTML and pictures are kept under the copy's own name (a hash of it), so they go when it changes.
- **The check is one round trip.** Asked through the ordinary read it took 1.4 to 3.4 s, on every visit after a quiet
  five minutes. The router now asks for it with the revision, and `/site/revision` says `stands` when the note's tree row,
  rules and front matter flags, all from the workspace's object, still publish the page. It is only ever a yes: anything
  else, a slow answer included, is asked again through `/site/page`, which also records a restriction nobody reported.
  A document asks it only on a site with a design of its own, so a page with the default look waits for nothing.
- **The page's note is read in one call too.** The ordinary read asks about eight things in turn, about 2 s of a first
  visit after a Publish. `siteNoteNow` asks the workspace's object for the words, the rules and the site's folder at once,
  and the page is judged from those words by the same code. When it says nothing, the ordinary read answers. The call
  writes nothing: a save cut off halfway is left for the ordinary read, which finishes it and backs it up.
- **An open page takes itself down.** One small script, allowed by its hash, asks for the site's revision every 30
  seconds while the page is looked at, when its tab is shown and when Back restores it, and loads the page again when it
  moved. No other script runs.
- **`Vary: *` keeps it out of the app.** The app's service worker stores the last document it saw as its offline shell. No
  response with `Vary: *` can be stored, by workers already installed either. Any page an old worker had stored would
  otherwise open in place of the app. An `email_off` comment, not `no-transform`, stops Cloudflare rewriting addresses
  inside the page: `no-transform` would also stop it compressing the page.
- **A page the app draws waits for nothing new.** `/site/revision` says from the site's rows whether its own design draws
  the page. A page that turns out to have a form is remembered as the app's for that revision.
- **When in doubt, the app.** A page that isn't ready in six seconds, or can't be drawn, gets the app as before.
- **Visits to these pages no longer reach the app's analytics.** The router counts them, per site and page
  ([site-visits](../observability/site-visits.md)). Where somebody first came from is still noted on
  context.lc, by the script the guides use.

The first visit to a page after Publish, in each Cloudflare location, still waits for `/site/page`. An open page has the
pages it links to made ready, so the next click does not.

`finishedPage.test.ts`, `sitePages.test.ts`, `sitePage.test.ts` and `appShellWorker.test.ts` fail if this is reversed.
