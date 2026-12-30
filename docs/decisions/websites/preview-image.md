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

A public page with its own `image:` also suggests that picture to Safari for
Add to Home Screen. Use a square PNG with the subject centered for an icon.
The link uses the same versioned public picture endpoint. A page without
its own picture leaves the choice to the browser. Remove and add a saved
shortcut again to pick up a changed picture.
