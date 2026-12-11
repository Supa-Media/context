/**
 * How a website is built, as lines an agent can act on: which note draws every
 * page, which stylesheets apply, which layout each page names, and which note
 * holds each address's words (Dev, 2026-12-11: "Tex in particular is really
 * bad at even understanding the websites architecture and how to make
 * changes"). Read from a site status (`site.js`), so it is never a second
 * guess at the folder.
 */

/** A page's address and the note behind it, with what the map knows of it. */
function pageLine(page) {
  const bits = [];
  if (typeof page.title === "string" && page.title !== "") bits.push(`"${page.title}"`);
  if (typeof page.nav === "number") bits.push(`menu ${page.nav}`);
  if (typeof page.layout === "string" && page.layout !== "") bits.push(`layout ${page.layout}`);
  if (page.status === "draft") bits.push("draft: not published");
  if (page.audience === "members") bits.push("members only");
  if (page.role === "html") bits.push("all HTML");
  return `${page.address ?? "(no address)"} ← ${page.path}${bits.length > 0 ? ` (${bits.join(", ")})` : ""}`;
}

/**
 * The site map, or [] for a site with no pages. `pages` is a status's pages:
 * `{ path, address, status, audience, role, title?, nav?, layout? }`.
 */
export function describeSiteMap(pages) {
  if (!Array.isArray(pages) || pages.length === 0) return [];
  const of = (role) => pages.filter((page) => page.role === role).map((page) => page.path);
  const frame = of("frame");
  const styles = of("style");
  const scripts = of("script");
  const layouts = pages.filter((page) => page.role === "layout");
  const routes = pages
    .filter((page) => page.role === null || page.role === undefined || page.role === "html")
    .sort((a, b) => (a.address ?? "").localeCompare(b.address ?? ""));
  const usedBy = (layout) => {
    const name = layout.path.split("/").pop().replace(/\.html\.md$/i, "");
    const users = routes.filter((page) => page.layout === name).map((page) => page.address ?? page.path);
    return users.length > 0 ? ` (used by ${users.join(", ")})` : " (no page names it)";
  };
  const lines = ["how this site is built:"];
  lines.push(
    frame.length > 0
      ? `- frame around every page (header, menu, footer, { content }): ${frame.join(", ")}`
      : "- frame: the default one; write website/layout.html.md to change the header, menu or footer",
  );
  lines.push(
    styles.length > 0
      ? `- stylesheets on every page (colours, fonts, spacing): ${styles.join(", ")}`
      : "- stylesheets: none, the default look; write website/style.css.md to change colours and fonts",
  );
  if (layouts.length > 0) {
    lines.push(`- layouts a page picks with layout: <name>: ${layouts.map((layout) => `${layout.path}${usedBy(layout)}`).join("; ")}`);
  }
  if (scripts.length > 0) lines.push(`- scripts (not run yet): ${scripts.join(", ")}`);
  if (routes.length > 0) {
    lines.push(`- pages, address ← note (each page's words are its note):`);
    for (const page of routes) lines.push(`  - ${pageLine(page)}`);
  }
  return lines;
}
