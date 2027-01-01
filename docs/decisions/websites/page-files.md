# A page opens the PDFs its note links, from the workspace's own files

2026-12-31, in a group chat: a person sent a PDF and asked for it under a list on a page, as a link reading "more
detailed list". A page could not link one: nothing opened a stored PDF for a visitor. Dev2, 2027-01-01: "Do we support
pdfs?"

**Where it is kept.** In the workspace's own file store, as it came, beside its pictures and the files attached to Agent
Mail (`file-<hash>.pdf`, [attachments](../app-and-console/agent-mail-attachments.md)). An agent puts it there with the
same `write` that links it: a PDF goes in `images`, as data or through an upload link, and `[words](<Full list.pdf>)` is
pointed at the stored copy (`apps/mcp/src/notes/notePdfs.js`). It is never read on the way in, so a PDF too long for an
AI to read can still be linked.

**What opens it.** The page's own note, as with a picture ([picture-addresses](./picture-addresses.md)). Serving a page
anyone can see, Convex turns the link into `context.lc/_site/file/<handle>/<name>?path=<page>`. The router answers there
only while the page an anonymous visitor gets holds that very address, and Convex resolves the page again before it reads
the file (`lib/websites/pageFile.ts`). So a PDF named in a private note, a draft, a members-only page or an unpublished
edit has no address, and taking the link or the page back takes the file back. A PDF has no visibility of its own.

**Leaving with it.** Download as folders carries each PDF a note names, beside its pictures
(`apps/mobile/features/console/files/imageDownload.ts`).

**Limits.** 11 MB, because Convex hands the file over whole and one answer there can't pass 16 MB, counted as text. PDFs only: the bytes
are checked at each step, and every other kind stays a download for members. A members-only page doesn't open its PDFs
yet; the site check says so. A link typed in a layout's HTML goes nowhere: it belongs in the page's note. The app's own
editor shows the link but doesn't open it yet.

**What a simplification costs.** An address that answered for any stored name would publish files attached to mail; one
that trusted the router alone would hand them to whoever asked Convex directly. `websitePageFile.test.ts` and
`infra/router/src/siteFiles.test.ts` fail if either comes back.
