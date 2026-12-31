# A site's page is asked for with its document

Measured Dec 31 2026: a page at `context.lc/<handle>` stayed white for about six seconds on a first visit. Three waits
ran one after another: 2 to 4 s asking whether the page is published, the app's bundle, then the page itself.

- **The published check reads rows only.** The router asks `/site/revision` with the page's address (about 0.25 s).
  It used to ask `/site/preview`, which reads the note and its card's picture, took about as long as its own 2 s
  limit, and was then asked again. Members-only, draft and absent stay one answer, a 404.
- **The page is asked for beside the bundle.** The document carries a `Link: rel=preload` header for `/_site/page`
  (`infra/router/src/pageAhead.ts`), at every address a site has. The app's request takes that answer. Both must use the
  same address and credentials mode, or the browser asks twice.
- **A copy is still kept five minutes, and no longer.** Longer copies would be faster for a quiet site, but a change that
  narrows a page can be noticed only when its live note is read, and the five minutes bound that. The document holds no
  word of the page, so a page made private or unpublished goes as fast as it did before.

`pageAhead.test.ts`, `cleanUrls.test.ts` and `sitePage.test.ts` fail if this is reversed.
