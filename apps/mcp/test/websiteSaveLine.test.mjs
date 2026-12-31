/**
 * A save under website/ says what it is on the site and that it waits for
 * Publish (Dev, 2026-12-11), and a save anywhere else says nothing.
 *
 * ## Sabotage record
 *
 *   `insideSite` returning null always → every website check fails.
 *   `typedLine` returning "" always → "a layout with a page's words typed into it" fails.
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

const layout = (html) => websiteSaveLine(["website/team.html.md"], `Team layout.\n\n\`\`\`html\n${html}\n\`\`\`\n`);
const WORDY = `<ul>${"<li>Check the stage lights before doors</li>".repeat(5)}</ul>`;

test("a layout with a page's words typed into it says to move them to the note", () => {
  assert.match(layout(WORDY), /not live until you publish: .*\. This HTML holds 30 words itself, .*the page's note, one ## per section/);
  assert.match(layout('<img src="upload-1.webp"><img alt="b" src=b.png>{ content }'), /holds 2 pictures itself/);
});

test("a layout that only arranges the note's words says nothing more", () => {
  const arranged = '<style>p { color: red }</style><h1>{ page.title }</h1>{ each s in page.sections }<h2>{ s.heading }</h2>{ s.content }{ end }<a href="/">Back home</a>';
  for (const html of [arranged, '<img src="{ item.link }">', '<img src="logo.png">{ content }', `<!-- ${"note ".repeat(40)} -->{ content }`, `<form data-context-form="@a/b">${WORDY}</form>`]) assert.doesNotMatch(layout(html), /This HTML holds/);
  assert.doesNotMatch(websiteSaveLine(["website/layout.html.md"], `\`\`\`html\n${WORDY}\n\`\`\``), /This HTML holds/);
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

const page = (body) => websiteSaveLine(["website/team.md"], `# Team\n\n${body}\n`);

test("pictures on separate lines are told to share one line for a grid", () => {
  for (const body of ["![](1.webp)\n![](2.webp)", "![](1.webp)\n\n![](2.webp)", "![[1.jpg]]\n![[2.jpg]] <!-- context: align=center -->"]) assert.match(page(body), /not live until you publish: .*\. 2 pictures follow each other on separate lines, .*all on ONE line .*display: grid.*say it isn't one yet/);
});

test("pictures on one line are told a stylesheet makes the grid", () => {
  for (const body of ["![](1.jpg) ![](2.jpg)", "![[1.jpg]] ![[2.jpg]] <!-- context: align=center -->"]) {
    assert.match(page(body), /2 pictures share one line, .*display: grid/);
    assert.doesNotMatch(page(body), /ONE line/);
  }
});

test("other pictures say nothing, and a hostile line costs nothing", () => {
  for (const body of ["![](1.jpg)", "![](1.jpg)\n\nWords between.\n\n![](2.jpg)", "See ![](1.jpg) and ![](2.jpg) here", "[a](1.jpg)\n[b](2.jpg)", "- ![a](1.jpg)\n- ![b](2.jpg)", "```\n![](1.jpg)\n![](2.jpg)\n```"]) assert.doesNotMatch(page(body), /pictures (?:share|follow)/);
  const started = Date.now();
  page("![".repeat(100_000));
  page("![](".repeat(50_000));
  assert.ok(Date.now() - started < 1_000);
});
