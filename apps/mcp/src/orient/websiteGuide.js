/**
 * How an agent builds this context's website, shown by `orient` when the
 * context has a `website/` folder. Short on purpose: the full rules are the
 * site's own (docs/decisions/websites/code-notes.md), and an agent that has
 * this much can write a site Publish accepts.
 */

export const WEBSITE_ROOT_PREFIX = "website/";

export const WEBSITE_GUIDE = [
  "## Building this context's website",
  "",
  "`website/` is this context's website. Every file is a note.",
  "",
  "- **Saving is not publishing.** Owners/editors: manage `website`: `{ action: \"status\" }` maps the site (frame, stylesheets, layouts, each address's note); `{ action: \"check\" }` lists broken links, pictures, cleaner removals, empty pages (`inspect: \"website/x.css.md\"` shows a note as drawn); `{ action: \"publish\" }` publishes every saved change in one call; `{ action: \"screenshot\", page: \"/\" }` shows three widths; `{ action: \"history\" }` lists publishes, `revision` writes one back. Others ask someone to Publish.",
  "- **Pages** are notes: `index.md` is `/`, `about.md` is `/about`. Frontmatter: `title`, `description`, `nav: 1` (menu order), `layout: cards`, `draft: true`, `image: card.jpg` (link preview; `index.md`'s covers the site). Link to a page by its address (`/about`), not its file (`/index`).",
  "- **Words, links and pictures go in the page's note**, a `##` per section, so people can edit them. HTML only arranges them, CSS only styles them.",
  "- **`layout.html.md`** is the frame around every page: header, logo, nav, footer, and `{ content }` where the page goes.",
  "- **`<name>.html.md`** is a layout a page picks with `layout: <name>`; one no page names is an all-HTML page at `/<name>`.",
  "- **`<name>.css.md`** is a stylesheet for every page, scoped for you: `:root`, `html` and `body` mean the site, so never write `.ctx-site`. Put colours and fonts in `:root`; `@import` Google Fonts.",
  "- A base sheet comes first (a `--width: 44rem` column, margins); yours overrides it, and `base: off` in a stylesheet's frontmatter drops it. The page scrolls by itself: no full-height scroll boxes, no `overflow: hidden` on `body`.",
  "- A code note holds one fenced block in its name's language (```html, ```css); other prose isn't published.",
  "- Layout fields: `{ content }`, `{ site.name }`, `{ page.title }`, `{ page.description }`, `{ page.intro }`, and loops `{ each item in site.nav }…{ item.link } { item.title } { item.current }…{ end }`, `{ each s in page.sections }…{ s.heading } { s.text } { s.link } { s.content }…{ end }` (one section per `##`).",
  "- **Forms**: in HTML, `<form data-context-form=\"@handle/link\">` (the form's collect link) fields named as in its block, plus a `data-context-done` thank-you. Answers go to its CSV and wake its playbook.",
  "- **Query** (`?m=a,b`): `data-context-if=\"m=a !m\"` shows an element if a test holds (`m`, `!m`, `m=a`; hidden fields aren't sent); `data-context-param=\"m\"` fills a field.",
  "- HTML and CSS are cleaned: no scripts, event handlers, SVG or iframes but a Spotify or Instagram embed (on its own line in a note; other HTML in a note shows as words); pictures only from this workspace: attach them in the same write, as its `images` argument, and `src=\"logo.png\"` or `url(logo.png)` is pointed at the stored copy; no remote `url()`.",
  "- Published at `context.lc/<handle>` and the owner's `domain`.",
  "- **No site scripts yet** (later, sealed boxes). Tell the person: no analytics or chat bubbles. Menus, dark mode: CSS.",
].join("\n");

/** Whether this connection can see a website folder in the survey, wherever it is nested (`survey.jobs`). */
export function hasWebsiteFolder(survey) {
  return (
    (typeof survey.jobs?.website === "string" && survey.jobs.website !== "") ||
    survey.folders.some((folder) => folder.prefix === WEBSITE_ROOT_PREFIX) ||
    survey.rootNotes.some((note) => note.key.startsWith(WEBSITE_ROOT_PREFIX))
  );
}

/** The guide, when this connection can see a website folder. */
export function websiteGuideFor(survey) {
  return hasWebsiteFolder(survey) ? WEBSITE_GUIDE : null;
}
