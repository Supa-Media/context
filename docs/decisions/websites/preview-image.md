# Websites: a site can choose its link preview picture

_Asked for by Dev, 2026-12-22: "can we add a property in index for context
websites so that people can update the og image? right now it cant be changed"._

`image: card.jpg` on `website/index.md` is the picture links to every page of
the site show, in place of the card drawn from the page's title. Another page's
own `image:` wins for that page. 1200 x 630 fits every unfurler.

- **Nothing new is stored.** The line names a picture already in the
  workspace's store by its leaf, alone or as an embed, and an agent attaches
  one with the write's `images`, as it does for a page's other pictures.
- **Publishing is what puts it out.** The line is read from the published copy
  of the page, so a saved change waits for Publish. The page is resolved as an
  anonymous visitor, so a members-only page's picture never leaves, and a
  members-only home page lends its own to nobody.
- **It is served at the card's own address** (`/og/page.png`), under a version
  made from the leaf, which is a content hash: a new picture is a new URL, and
  only a page's current version is answered. The type and size in the tags are
  read from the bytes. A picture over 2 MB, or bytes that are no picture, is
  treated as none.
- **A line that names no stored picture is not a page problem.** Notes had
  `image:` properties before it meant this, and a problem takes a page off the
  site. The drawn card stays, and the site check says why. A remote address is
  one of these: it is never fetched or passed on, so a preview cannot send a
  crawler to another host.

- **A preview is quick, because a crawler does not wait.** The first live site
  with a picture took 2 to 3 seconds to answer and sometimes ran past the
  router's 2.5, which answers with a bare product title the chat then keeps
  (2026-12-22). So a preview passes every check a visitor's page does and then
  draws only what its words need (`resolveForPreview`): never the design, and
  not the text when the page has a description. The home page is asked beside
  the page, not after it, and the router waits 6 seconds.

**What a simplification costs.** Naming the picture in the request, rather than
reading it from the page, publishes every picture in the store.
`apps/convex/__tests__/websitePreviewImage.test.ts` fails if a page hands out a
picture for another page's version, a members-only page's, or one that is saved
and not published; `infra/router/src/site.test.ts` fails if a type that is not a
picture is served.

## Optional page favicon

To give a public page its own browser tab and Home Screen icon, set
`favicon` in its frontmatter and publish. Choose a square PNG, ideally
180 × 180 pixels or larger. The wide picture for shared links stays separate.

```yaml
---
title: Sunday Messages
image: sunday-cover.jpg
favicon: sunday-icon.png
---
```

Both names refer to pictures already stored in this workspace. The favicon
uses the same checks and limits as pictures embedded on the page, and is
counted first, so a page full of photos never pushes it out. Without
a usable favicon, the tab keeps the workspace icon and the Home Screen
uses the page's own `image` when available. An icon on the homepage applies
only to that page. Remove and add an existing shortcut again to refresh it.
