/**
 * A site status maps how the site is built (Dev, 2026-12-11), so an agent
 * knows which note to change for the look, the frame or a page's words.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { describeSiteMap } from "../src/tools/notes/siteMap.js";

const PAGES = [
  { path: "website/index.md", address: "/", status: "live", audience: "public", role: null, title: "Home", nav: 1, layout: null },
  { path: "website/forms/serving.md", address: "/forms/serving", status: "live", audience: "public", role: null, title: "Serving", nav: null, layout: "serving-form" },
  { path: "website/new.md", address: "/new", status: "draft", audience: "members", role: null, title: "New", nav: 2, layout: null },
  { path: "website/layout.html.md", address: null, status: "live", audience: "public", role: "frame" },
  { path: "website/site.css.md", address: null, status: "live", audience: "public", role: "style" },
  { path: "website/serving-form.html.md", address: null, status: "live", audience: "public", role: "layout" },
  { path: "website/spare.html.md", address: null, status: "live", audience: "public", role: "layout" },
];

test("the map names the frame, the stylesheets, each layout's pages and each address's note", () => {
  const text = describeSiteMap(PAGES).join("\n");
  assert.match(text, /frame around every page \(header, menu, footer, \{ content \}\): website\/layout\.html\.md/);
  assert.match(text, /stylesheets on every page \(colours, fonts, spacing\): website\/site\.css\.md/);
  assert.match(text, /website\/serving-form\.html\.md \(used by \/forms\/serving\)/);
  assert.match(text, /website\/spare\.html\.md \(no page names it\)/);
  assert.match(text, /\/ ← website\/index\.md \("Home", menu 1\)/);
  assert.match(text, /\/forms\/serving ← website\/forms\/serving\.md \("Serving", layout serving-form\)/);
  assert.match(text, /\/new ← website\/new\.md \("New", menu 2, draft: not published, members only\)/);
});

test("a site with no code notes says how to add them, and an empty site has no map", () => {
  const text = describeSiteMap([PAGES[0]]).join("\n");
  assert.match(text, /write website\/layout\.html\.md/);
  assert.match(text, /write website\/style\.css\.md/);
  assert.deepEqual(describeSiteMap([]), []);
});
