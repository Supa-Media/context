# A page's pictures have their own address, read from Cloudflare's storage

Decided by the owner (Seyi, 2026-12-22), after a large photo inside a page's
answer blanked a live homepage: pictures are not embedded in the page. And on
2027-01-01, after one more photo on a page of 25 took it past a page total and
ten others turned into their alt text: pictures are read straight from
Cloudflare's storage, so a page has no total.

Asked for `pictures: "linked"`, Convex answers a page anyone may see with each
stored picture as its address,
`/_site/picture/<handle>/<sha256>.<type>?path=<page>`, and reads none of their
bytes (`lib/websites/images.ts`, `linkedPictureLeaves`). The router asks for
every page that way, and so does the app for a signed-in visitor on the
router's origin. The address names a hash of the stored name, never the name.

**What answers an address.** The router finds it in the page's anonymous answer
at the site's current revision, or answers 404 (`infra/router/src/sitePictures.ts`).
A picture it does not hold it asks the gateway for, over a service binding
(`infra/router/src/storedPicture.ts`, `POST /site/picture`,
`apps/mcp/src/http/sitePicture.js`). The gateway trusts neither: it asks the
control plane, which resolves the page for nobody and says which workspace it is
in and which pictures it publishes (`/site/page` with `pictures: "held"`,
`lib/websites/pagePicture.ts`), and reads only a picture on that list. So a
picture in a draft, a private note or a members-only page has no address and
is never read, and a restriction, a Publish without it, or a site turned off
ends one as soon as it ends the page.

**How the gateway opens the storage for nobody.** With the sealed binding in the
workspace's own object, answered to this one reader with no rules to read a note
by ([credential-basics](../storage-and-credentials/credential-basics.md)). The
control plane hands over no credential for it. `held` takes the gateway's secret
because it names the workspace of a public page; a leaked secret learns that and
still opens nothing.

**When the gateway cannot say** (no kept binding, a workspace not on its object,
a deploy without the binding), the router asks Convex for that one picture, which
judges the page the same way. That picture's bytes do pass through Convex, one
at a time and under no page total.

**How long.** A picture is kept at the edge a day under its page's own copy, and
looked for again behind a visit after an hour, so one deleted from storage while
its page still shows it stops on the next. The gateway keeps which pictures a
page publishes for 30 seconds, so a page's pictures are not a question each. Only
a yes is taken from that list. The router refuses a page taken back at once;
somebody who asks the gateway itself, by a name the page showed them, may get
that picture for the rest of the 30 seconds.

**An outage is not an answer.** Only a 404 the gateway marks `Site-Picture: none`,
or Convex's own for a page it could read, drops a kept picture; anything else is
a 503. The gateway reads three at once in an isolate (`http/inFlight.js`), and the
router passes the bytes on without holding them, because a page's pictures are
all asked for together and would not all fit in memory.

### What is still inside the answer

- The pictures of a site's design, as its release kept them: 24 and 4 MB. The
  router takes each of 8 KB or more out of the copy it keeps and serves it from
  that copy, at the same kind of address, a hash of its bytes.
- A members-only page's pictures, and every page's in the native app, which has
  no router: 40 and 7 MB for a page, 2 MB for one. An address is answered for
  anyone, so a members-only page names none.
- The homepage snapshot's: 24 and 4 MB.
- An answer the router may not keep (a restriction pending, a site not scanned
  yet), with a page's 40 and 7 MB: its pictures could not be kept either, and
  each would have the whole page made again.

If the whole answer would still pass 15 MB, under Convex's 16 MiB and the
router's `MAX_ANSWER`, the page's last inline pictures are left out. The site
check names what these leave out.

For a page anyone may see, one picture may be as large as one can be stored
(5 MB), and 500 of them is a bound on the list, not on a page.

**What a simplification costs.** A route that answered for any stored name would
publish every picture in the workspace; one outside the revision would keep
serving a picture its page no longer shows; a gateway door that believed the
router, or that took a workspace's id, would read any workspace's pictures for
whoever asked; a cleaner that let a site's own code name these addresses would
let one site draw another's. `infra/router/src/sitePictures.test.ts`,
`infra/router/src/storedPicture.test.ts`, `apps/mcp/test/sitePicture.test.mjs`,
`apps/convex/__tests__/websiteImages.test.ts`,
`apps/mobile/__tests__/websiteImages.test.ts` and
`apps/convex/__tests__/siteDesignTemplate.test.ts` fail if any comes back.

### One storage operation for inline images

The pictures an answer carries inline are read together by one internal file
operation (SUPA-93). This opens the workspace's Cloudflare store once for the
group. Up to four reads run together. Each leaf still goes through the image
reader and each failure leaves only that picture out. The operation applies the
byte budget in embed order before returning bytes. No public operation accepts a
list of leaves.
