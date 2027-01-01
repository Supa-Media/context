# Every website is also at `<handle>.ctxlc.site`

_Decided by the owner, 2026-10-02 (the domain picked 2026-10-03)._

A workspace's website is served at three addresses: `context.lc/@handle`,
`<handle>.ctxlc.site`, and the owner's custom domain if they connected one.
The sites domain exists so that a site can one day run its own code without
sharing an origin with `context.lc`, where people are signed in. Each
`<handle>.ctxlc.site` is its own origin, so one cannot read another's storage.
The domain is **not** on the Public Suffix List (checked 2026-12-04; see "Site
scripts run sealed" below), so to a browser every site is the same *site* for
cookies: the router therefore sets and passes on no cookie there
(`siteWorker.ts`, tested in `infra/router/src/site.test.ts`).

What it serves is decided exactly as `/@handle` is, and by the same code:

- The router treats it as a customer domain (`infra/router/src/siteWorker.ts`):
  no sign-in, no console, no `/@other/` addresses, `noindex` on everything.
- `resolveHost` answers `<label>.ctxlc.site` from the label's name claim, and
  only while that workspace's website is on
  (`apps/convex/functions/lib/customDomains/sitesDomain.ts`). It then serves
  the release `/@handle` serves, narrowed by the same `privacy.md` at once.
  The address publishes nothing that was not already published.
- No plan check. A website is not Premium; its design is, and an unpaid
  site is already drawn in the default look wherever it is served.
- `ctxlc.site` and `www.ctxlc.site` have no site and go to `context.lc`.
- No name on the sites domain can be connected as a custom domain
  (`hostname.ts` refuses it), so no workspace can claim another's address.

What a "simplification" would cost: serving it from `context.lc`'s routing
table would put a site and a signed-in session on one origin's neighbour;
skipping the website-on check would publish a `website/` folder the owner
never turned on. `apps/convex/__tests__/customDomains/sitesDomain.test.ts` and
the "sites domain" cases in `infra/router/src/site.test.ts` fail if either
comes back.

## People are given the context.lc address

_Decided by the owner (Seyi, 2026-12-31): "gives people the context.lc/ link
instead of the ctxlc link"._ Everything that names a site to a person or an
agent (a site status, a publish, turning a site on, orient's guide, Tex's "Your
site is at") says `context.lc/@<handle>`, and the custom domain where there is
one. `<handle>.ctxlc.site` goes on serving the same pages, so links already
sent keep working, but nothing hands it out: listed beside the first, agents
picked it, and people were sent a domain they did not know.
`siteGateway.test.ts` fails if a status names it again.

## A page opens at its clean address too

context.lc writes every site address in small letters and dashes before
anything looks it up, so `/<handle>/Summer%20Camp` is a 301 to
`/<handle>/summer-camp` (`infra/router/src/cleanUrls.ts`). The router has no list
of a site's pages, so the resolver matches that spelling back to the page
(`apps/convex/functions/lib/websites/cleanAddress.ts`): until 2027-01-01 it didn't,
and a page with a space or a capital in its name opened only on
`ctxlc.site`. A page published at the clean address itself wins, and when two
pages clean to one address neither is guessed. A named share at that address
keeps it. `websiteAddressResolution.test.ts` ("the address context.lc writes for it too") fails
without it.

## Site scripts run sealed, so the domain stays off the Public Suffix List

_Decided by the owner, 2026-10-03._ A site's scripts will only ever run in a
sandboxed frame without `allow-same-origin`, in their own box on the page. A
frame like that has an opaque origin and can set no cookie, so one
`<handle>.ctxlc.site` cannot plant cookies on another, and the domain needs no
Public Suffix List entry. What that gives up is page-level code: analytics and
tracking snippets, chat bubbles, cookie banners, pasted third-party scripts,
and scripts that change the whole page. Agents are told this in orient's
website guide and say it when asked for a site
(`apps/mcp/test/orientation/websiteGuide.test.mjs` fails if it goes). Page-level
JavaScript or raw static uploads on ctxlc.site need the list entry first; the
draft request is kept with the project's notes.

Not built yet: scripts, which are the reason the domain exists.
