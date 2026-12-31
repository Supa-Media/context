# Visits to hosted sites

_Decided 2026-12-31 (Dev2: "Yes, count per site")._

A hosted page is sent finished, without the app, so the app's analytics never see it opened. Before that, these visits
were one part of context.lc's total on the staff Usage page, and nobody could see them for one site.

- **The router counts, as it sends the page** (`infra/router/src/siteVisits.ts`): one Analytics Engine point in
  `site_visits` with the site, the page's address and which host it was opened on. No script, no cookie, and nothing
  about who opened it, so there is no count of different people.
- **A site is its workspace, never its name.** Points are kept under a hash of the workspace id, which `/site/revision`
  gives the router. Kept by name, somebody claiming a name another workspace gave up would read the old site's visits.
  A renamed site keeps its own.
- **What counts** is a browser opening a published page as a document. Pages fetched ahead, link previews, crawlers that
  say so and our own screenshots don't.
- **It is a good estimate, not an exact count.** Too many: bots in a real browser, and tabs left open, which load again
  when the site is published. Too few: moving about inside a site the app draws, and a page the browser had already
  drawn before the address was finished.
- **Who reads it.** A site's owners and editors, in its status (`site: { action: "status" }`), so Tex can answer them.
  Staff, for every site, beside the Usage page's figures (its list follows once
  its look is approved). The control plane reads the totals with the analytics token it already has
  (`apps/convex/functions/lib/websites/siteVisits.ts`), and "can't say" is never shown as nobody came.
- **Kept three months**, which is as long as Analytics Engine keeps a point.

A deployment without the `SITE_VISITS` binding counts nothing and works the same.
