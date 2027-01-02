# A page's large pictures have their own address

Decided by the owner (Seyi, 2026-12-22), after a large photo inside a page's
answer blanked a live homepage: pictures are not embedded in the page.

Convex still answers a page with its pictures inside, because that answer is
what decides which pictures are published. The router takes each one of 8 KB or more out of the copy it keeps
and serves it at `/_site/picture/<handle>/<sha256>.<type>?path=<page>`
(`infra/router/src/sitePictures.ts`), a layout's and a stylesheet's pictures
included. The address is on the page's own origin and names a hash, never a
leaf: a request is answered only from the anonymous answer for that page at the
site's current revision, so a picture in a draft, a private note or a
members-only page has no address, and a restriction ends one as soon as it ends
the page. The app keeps an inline picture or exactly this address, nothing else.
Signed-in visitors ask Convex directly, and an app that does not say
`pictures=linked` or an answer that is not kept still gets them inline.

**What a simplification costs.** A route that answered for any stored name would
publish every picture in the workspace; one outside the revision would keep
serving a picture its page no longer shows; a cleaner that let a site's own code
name these addresses would let one site draw another's.
`infra/router/src/sitePictures.test.ts`, `apps/mobile/__tests__/websiteImages.test.ts`
and `apps/convex/__tests__/siteDesignTemplate.test.ts` fail if any comes back.

### One storage operation for published images

The published page, design or homepage snapshot passes its selected leaves
together to one internal file operation (SUPA-93). This opens the workspace's
Cloudflare store once for the group. Up to four reads run together. Each
leaf still goes through the image reader and each failure leaves only that
picture out. The operation applies the byte budget in embed order before
returning bytes. No public operation accepts a list of leaves.

### How much one page may show

A website page carries up to 40 pictures and 7 MB of them, its icon included.
It was 24 and 4 MB until 2027-01-01, when one more photo on a page of 25 took
it past 4 MB and ten others turned into their alt text, with nothing said.
The homepage snapshot and a design's own pictures keep 24 and 4 MB. A design
repeats a picture wherever it is used, so once it is drawn the page's last
pictures are left out if the whole answer would pass 15 MB, under Convex's
16 MiB and the router's `MAX_ANSWER`. The router keeps every picture at its
address before it answers the page. The site check names a page over either
limit, from the sizes of the first 40 pictures it reads.
