# Visits to hosted sites

_Decided 2026-12-31 (Dev2: "Yes, count per site")._

A hosted page is sent finished, without the app, so the app's analytics never see it opened. Before that, these visits
were one part of context.lc's total on the staff Usage page, and nobody could see them for one site.

- **The router counts, as it sends the page** (`infra/router/src/siteVisits.ts`): one Analytics Engine point in
  `site_visits` with the site's name, the page's address and which host it was opened on. No script, no cookie, and
  nothing about who opened it, so there is no count of different people.
- **What counts** is a browser opening a published page as a document. Pages fetched ahead, link previews and crawlers
  that say so don't. A bot in a real browser does, and moving about inside a site the app draws counts once.
- **Who reads it.** A site's owners and editors, in its status (`site: { action: "status" }`), so Tex can answer them.
  Staff, in Hosted sites on the Usage page. The control plane reads the totals with the analytics token it already has
  (`apps/convex/functions/lib/websites/siteVisits.ts`), and "can't say" is never shown as nobody came.
- **Kept three months**, which is as long as Analytics Engine keeps a point. A name changed since keeps its earlier
  visits under the earlier name.

A deployment without the `SITE_VISITS` binding counts nothing and works the same.
