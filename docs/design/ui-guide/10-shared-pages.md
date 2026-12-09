# 10. Shared pages (.page)

By Urkel, Dec 9, 2026. Approved Dec 9, 2026. The text of the [Context UI/UX guide](./README.md); its live mocks and review comments stay in the Context project `projects/context-ui-ux-guide/`, which leads this copy.

**Sayo, 9:46 PM ET Dec 8, on the shared status page:** the .page format "needs to go", and "why cant this be a regular note". **Call 8, picked by Sayo (Dec 8): B, a shared page becomes a regular note with a status line, and no pill.** It is read in the same note reader as every other note.

## What is wrong with today's page

- It has its own look that nothing else in Context uses: a mono uppercase eyebrow, a display title two sizes past anything in the app, sans headings at 40, a tinted pill, and ruled checkbox rows. That is the template look R1 rules out.
- It is a second reader to keep in step. Every type, colour and component rule in this guide would have to be built twice, once in the app and once in the page renderer (texShared/pages, page-frame).
- #377 (a re-tint, flag off) and draft #394 (pages drawn with the app's own components) both kept the format and only changed its paint. Both stop if Sayo picks A.

## Call 8: what a shared status page should be

```csv
Option,What it is,What you give up
"A. A regular note","Tex and agents write a plain note. Shared by link, it opens in the normal note reader, read-only for people outside: Libron title, a one-line meta row (status, date, who), then the note. Checklists are the note's own task list.","The page-only blocks (charts, progress bars, people and place cards, wide tables) until the note reader has them as shared components; the page cover on a link preview becomes the note's first heading and paragraph"
"B. A regular note with a status line (picked)","As A, plus the status line (call 1) under the title when the note has a status: plain words with a pencil mark, never a pill","Same as A; one more piece on top of the note"
"C. Keep .page, redrawn in style A","Draft #394: pages drawn with the app's own components, its own layout kept","A second reader to maintain forever; still a different thing from a note"
```

## What B takes, and what stays

- **Nothing in the content is lost.** A .page.md is already Markdown with front matter; becoming a note is a rename, and every reader (export, search, AI clients) already reads it as text.
- **Link previews:** pages preview their cover today (owner decision, Oct 27, privacy-and-sharing/page-covers). With B, a linked note previews its title, status line and first paragraph. Changing that decision is the owner's call; Steve takes it to Seyi.
- **Blocks only pages draw** (chart, progress, people, places, table) are findings for the note reader, built once as shared components (section 3), never as page-only parts.
- **Tex writes pages** through its pages skill. Writing notes instead changes how Tex behaves, so it needs Tex's staging day. Old .page.md files are converted in one pass; nothing is deleted.
- Steve scopes the order; the freeze holds until Sayo approves the guide, so no page change ships before then.

## See it

Switch between today's page and A and B (picked), in light or dark. Same fake content in all three. On Mobile, A and B are the phone note reader.

