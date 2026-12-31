# The apex's crawler surface

### Search and answer engines are recognised by name, and only real pages are offered to them (2026-11-26)

**Decision.** `infra/router` names the AI search and answer crawlers outright
(`OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Perplexity-User`,
`Claude-SearchBot`, `Claude-User`) in `preview/crawlers.ts`, because their
published User-Agents carry a full desktop Chrome string and the generic
`…bot` fallback is suppressed for anything that looks like a browser. The
sitemap (`publicPages.ts`) lists only addresses that answer Googlebot with a
200, self-canonical page that is not `noindex`, and a test fetches every entry
to hold it to that. `robots.txt` is the apex's own file (`robotsTxt.ts`,
Cloudflare's managed AI-crawler list with GPTBot and ClaudeBot allowed, and
Semrush's free tools (SemrushBot-FT) allowed by name since 2026-12-30)
followed by the sitemap's address, served from the Worker rather than relying
on Cloudflare's managed robots.txt toggle.

A crawler asking for an address that is not a page no longer gets the sign-in
card with `/` as its canonical (a soft 404 pointing everything at the
homepage): `/privacy` and `/terms` move to their complete static documents
(`apps/mobile/public/legal/`, generated from `features/legal/content.ts`), a
bare address the homepage website may own is that page's own card or a real
404. Console and name-bearing addresses keep the frozen card and still ask
nobody.

### The MCP endpoint is on a page of its own (2026-11-27)

**Decision.** An assistant asked whether it can connect to context.lc has to
find `https://mcp.context.lc/mcp` without running the app. So the homepage's
agent block names the endpoint and OAuth (its description did too until
2026-12-30, see below),
`llms.txt` opens with three lines (endpoint, transport, auth) ahead of its
heading, and `/mcp` is a public, self-canonical page that says the same three
things first, with `/mcp.md` as its markdown. Bare `/connect`, where someone
guesses that page is, is a 301 to `/mcp` for a crawler and a person alike; it
replaces the crawler 404 above. The gateway's own bare hostname
(`GET https://mcp.context.lc/`, `apps/mcp/src/http/landing.js`) answers with a
short page naming the endpoint and linking `/mcp`, instead of
`404 {"error":"not_found"}`.

**What a "simplification" would cost.** Redirecting `/connect` by prefix would
send `/connect/<provider>/<token>` to `/mcp` and drop a one-use connect token
or an OAuth callback's `code` and `state`; only the exact path moves. Serving
the landing page from `GET /mcp` would answer an MCP client's GET on the
transport path with HTML; it stays a 405. Matching the landing before the
other gateway routes would let it take a route's answer; it is the last check
before the 404, for `GET` and `HEAD` on `/` with no workspace selector only.

**Tests.** `infra/router/src/publicPages.test.ts` (`/mcp`, `/connect`, the
description, `llms.txt`), `apps/mcp/test/landing.test.mjs` (the landing, and
that the transport, the discovery documents and the OAuth routes are as they
were).

**What a "simplification" would cost.** Folding the AI crawlers back into the
generic rule serves them the Expo shell, which is an empty page to a reader
that runs no JavaScript. Answering a bare address with the frozen card again
tells search engines every such address is the homepage. Treating a control
plane that cannot be asked as "no page" would 404 a live page to Googlebot on
a blip; that case is a 503 with `Retry-After`.

**The one upstream call this adds.** A bare top-level address asks
`/site/preview` whether *Context's own* homepage website (the fixed
`HOME_SITE_HANDLE`) has a page there. No name the crawler typed reaches the
control plane as a workspace name; `worker.test.ts` pins the request body.

**Tests.** `src/publicPages.test.ts`, `src/icons.test.ts` (robots),
`src/preview/crawlersAndCards.test.ts` (User-Agents),
`scripts/public-privacy.test.mjs` (legal documents).

### Search data is read from the page, never written beside it (Dev2, 2026-12-30)

**Decision.** The homepage's description is Dev2's own sentence, short enough
for a search result to show whole; the endpoint stays in the page's agent
block, on `/mcp` and in `llms.txt`. Every guide and
agent page has a `BreadcrumbList`.
A page's `## Questions` section becomes `FAQPage`, and a guide's `## 1. …`
headings (or the ones its `steps` names) become `HowTo`, both read from the
same markdown the page draws (`infra/router/src/structuredData.ts`). The
company is described once, as Supa Media LLC, and `sameAs` holds only accounts
confirmed to be ours. `llms-full.txt` includes every guide.

Google stopped showing step results in 2023 and question results in May 2026.
The data is for the other readers of it, Bing and the assistants, so do not
expect Google's own test to report it; check it with validator.schema.org.

**What a "simplification" would cost.** Questions typed a second time as data
drift from the page, which search engines treat as spam. A rating or a social
account nobody checked is a false statement about the company.

**Tests.** `infra/router/src/structuredData.test.ts` compares every question,
answer and step with the words on the page.

### Each production deploy tells IndexNow which pages changed (Dev2, 2026-12-30)

**Decision.** `deploy-router.yml` reads the sitemap's pages before the deploy
and again once it is live, and sends IndexNow the ones that are new or read
differently (`infra/router/scripts/indexnow.mjs`). Bing, which some assistants
search with, then hears of a page in minutes. Neither step can fail a deploy,
and a page missed once (IndexNow refused, or the page did not answer) is not sent
again; send it by hand with the same script.
Bing Webmaster Tools' ownership tag is on the homepage while the GitHub Actions
variable `BING_SITE_VERIFICATION` holds its code; no code change turns it on.

**What a "simplification" would cost.** Production deploys many times a day.
Sending the whole sitemap each time tells IndexNow that unchanged pages
changed, which it asks sites not to do and answers with 429.

**Tests.** `infra/router/src/indexNow.test.ts` and `bingVerification.test.ts`.

### The plain public pages share one design (Dev2, 2026-12-29)

**Decision.** Guides, each guide, `/mcp`, `/shared-ai-memory`, `/claude`,
`/grokbot`, `/agents`, `/writing`, the not-found page and the two legal
documents are drawn in one frame: the homepage's top bar and footer
(`infra/router/src/pageShell.ts`), one stylesheet and one script
(`apps/mobile/public/static/public/`). `/guides` sorts cards by topic, with a
reading time counted from the words; to add a guide, write its words, give it an
address in `guides.ts` and a card in `guideFront.ts`. The words stay markdown,
served as they are at `<path>.md` for the guides that have one, so the page and
the markdown cannot drift. The pages are light only.

A crawler gets the stylesheet, the script, the drawings and the fonts as files,
not as a link card (`isPageLookFile`): Googlebot draws a page before it judges
it. The set is closed, so no other address stops answering a crawler with its
card. The legal documents carry no script, because they are read by reviewers
that run none.

**What a "simplification" would cost.** A page that writes its own styles again
is how these pages came to look unfinished. Dropping `isPageLookFile` leaves
every page bare to Googlebot, and nobody looking at the site would see it.

**Tests.** `infra/router/src/publicPages.test.ts` ("the look the pages share"),
`infra/router/src/guides.test.ts`, `infra/router/src/markdown.test.ts`,
`scripts/public-privacy.test.mjs`.
