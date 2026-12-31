# A site's page is asked for with its document

Measured Dec 31 2026: a page at `context.lc/<handle>` stayed white for about six seconds on a first visit. Three waits
ran one after another: 2 to 4 s asking whether the page is published, the app's bundle, then the page itself.

- **The published check reads rows only.** The router asks `/site/revision` with the page's address (about 0.25 s).
  It used to ask `/site/preview`, which reads the note and its card's picture, took about as long as its own 2 s
  limit, and was then asked again. Members-only, draft and absent stay one answer, a 404.
- **The page is asked for beside the bundle.** The document carries a `Link: rel=preload` header for `/_site/page`
  (`infra/router/src/pageAhead.ts`), at every address a site has. The app's request takes that answer. Both must use the
  same address and credentials mode, or the browser asks twice.
- **A copy is served for five minutes without a check, and no longer.** A change that narrows a page can be noticed only
  when its live note is read, and the five minutes bound that. An older copy is served only after that read
  ([finished-pages](./finished-pages.md)), and most public pages no longer wait for the app at all.
- **An early answer is checked before it is kept.** The page can be restricted or published while the bundle loads. The
  answer names the site's revision (`Site-Revision`), and the app asks again when the revision it watches differs.
- **While a restriction is pending, the check says "unknown" for every page**, and the app is served: the rows still hold
  the page being restricted, so a yes or a no would tell it from one that never was.

`pageAhead.test.ts`, `cleanUrls.test.ts`, `sitePage.test.ts` and `useWebsiteAddress.test.ts` fail if this is reversed.
