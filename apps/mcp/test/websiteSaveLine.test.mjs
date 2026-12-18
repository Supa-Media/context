/**
 * A save under website/ says what it is on the site and that it waits for
 * Publish (Dev, 2026-12-11), and a save anywhere else says nothing.
 *
 * ## Sabotage record
 *
 *   `insideSite` returning null always → every website check fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { websiteSaveLine } from "../src/tools/notes/websiteSaveLine.js";

const PUBLISH = 'manage { action: "website", args: { action: "publish" } }';

test("a page names its address and the one call that publishes it", () => {
  assert.equal(websiteSaveLine(["website/index.md"], "# Home\n"), `website: the page /; saved, not live until you publish: ${PUBLISH}`);
  assert.match(websiteSaveLine(["website/about.md"], "# About\n"), /the page \/about;/);
  assert.match(websiteSaveLine(["website/writing/index.md"], "# Writing\n"), /the page \/writing;/);
  assert.match(websiteSaveLine(["website/forms/serving.md"], "# Serving\n"), /the page \/forms\/serving;/);
});

test("a draft page says publishing leaves it out", () => {
  assert.match(websiteSaveLine(["website/new.md"], "---\ntitle: New\ndraft: true\n---\n\n# New\n"), /marked draft: true, so publishing leaves it out/);
});

test("code notes say which part of every page they draw", () => {
  assert.match(websiteSaveLine(["website/layout.html.md"], "```html\n{ content }\n```\n"), /the frame around every page/);
  assert.match(websiteSaveLine(["website/style.css.md"], ""), /a stylesheet on every page/);
  assert.match(websiteSaveLine(["website/cards.html.md"], ""), /layout: cards \(or, if none does, an HTML page at \/cards\)/);
  assert.match(websiteSaveLine(["website/app.js.md"], ""), /run no scripts yet/);
});

test("the path the agent wrote counts when the folder is nested elsewhere", () => {
  assert.match(websiteSaveLine(["website/about.md", "areas/website/about.md"], "# About\n"), /the page \/about;/);
});

test("anything outside website/ says nothing", () => {
  assert.equal(websiteSaveLine(["notes/website/a.md"], "# A\n"), null);
  assert.equal(websiteSaveLine(["projects/a.md"], "# A\n"), null);
  assert.equal(websiteSaveLine([undefined, "website.md"], "# A\n"), null);
  assert.equal(websiteSaveLine(["website/logo.png"], ""), null);
});
