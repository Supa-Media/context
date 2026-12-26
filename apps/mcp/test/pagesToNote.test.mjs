/**
 * Pages become notes (SUPA-286, `packages/shared/src/pages/toNote.cjs`): the
 * one conversion pass rewrites each `.page.md` as a plain `.md`. What a
 * person wrote must all still be there, the page's own look and its scripted
 * boxes must not be, and a block it cannot read whole is left as written.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named check observed failing, reverted.
 *
 *   `LOOK_FIELDS` emptied → "the page's look goes" fails.
 *   `box` taken out of `DROPPED_FENCES` → "a box's script never reaches the note" fails.
 *   `readWhole` returning true → "a block it cannot read whole is kept as written" fails.
 *   the `votes` column left out → "votes survive with their names and count" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { pageToNote, notePathForPage } from "../../../packages/shared/src/pages/toNote.cjs";

const PAGE = [
  "---",
  "title: Night out for 20",
  "theme: dusk",
  'accent: "#ff5500"',
  "layout: tabs",
  "cover: grill.jpg",
  "kicker: Plan",
  "---",
  "# Night out for 20",
  "",
  "Friday or Saturday, about **$45** a head. See [the menu](https://example.com/menu).",
  "",
  "```vote The Grill House",
  "It holds all 20 in its own room.",
  "- The Grill House | Private room",
  "  votes: Ada, Lin",
  "- Lantern | Kitchen open late",
  "  votes: none",
  "- Pier 9 | Walk from the L",
  "chosen:",
  "```",
  "",
  "```compare Quotes per head",
  "limit: 45",
  "- Grill House: $42 | Private room",
  '- Lantern: $48 | Late \\| "kitchen"',
  "```",
  "",
  "```css",
  ".pg h1 { color: red }",
  "```",
  "",
  "```box height=200",
  "<script>parent.postMessage('x', '*')</script>",
  "```",
  "",
  "- [ ] Collect deposits",
  "",
].join("\n");

test("a page's note name is its page name without .page", () => {
  assert.equal(notePathForPage("plans/night out.page.md"), "plans/night out.md");
  assert.equal(notePathForPage("plans/Night.PAGE.md"), "plans/Night.md");
  assert.equal(notePathForPage("plans/plain.md"), null);
  assert.equal(notePathForPage(".page.md"), null);
});

test("the words, links, tasks and kept front matter stay byte for byte", () => {
  const { text } = pageToNote(PAGE);
  assert.match(text, /^---\ntitle: Night out for 20\nkicker: Plan\n---\n/);
  assert.ok(text.includes("Friday or Saturday, about **$45** a head. See [the menu](https://example.com/menu)."));
  assert.ok(text.includes("# Night out for 20\n"));
  assert.ok(text.endsWith("- [ ] Collect deposits\n"));
});

test("the page's look goes", () => {
  const { text, dropped } = pageToNote(PAGE);
  for (const key of ["theme", "accent", "layout", "cover"]) {
    assert.doesNotMatch(text, new RegExp(`^${key}:`, "m"));
    assert.ok(dropped.includes(key), key);
  }
  assert.doesNotMatch(text, /```css|color: red/);
});

test("a box's script never reaches the note", () => {
  const { text, dropped } = pageToNote(PAGE);
  assert.doesNotMatch(text, /<script|```box|postMessage/);
  assert.ok(dropped.includes("box fence"));
  assert.doesNotMatch(text, /\n\n\n/, "a dropped fence leaves no run of empty lines");
});

test("the cover becomes the note's first picture, and only a plain file name or address does", () => {
  assert.ok(pageToNote(PAGE).text.includes("---\n\n![Night out for 20](grill.jpg)\n\n# Night out"));
  for (const cover of ["javascript:alert(1)", "data:text/html,x", "a b.jpg", "x)![y](z"]) {
    const { text } = pageToNote(`---\ntitle: T\ncover: ${cover}\n---\nWords\n`);
    assert.doesNotMatch(text, /!\[/, cover);
  }
});

test("votes survive with their names and count", () => {
  const { text, converted } = pageToNote(PAGE);
  assert.ok(converted.includes("vote"));
  assert.ok(text.includes("**The Grill House**\n\nIt holds all 20 in its own room.\n"));
  assert.ok(text.includes('"Option","Detail","Votes","Count"'));
  assert.ok(text.includes('"The Grill House","Private room","Ada, Lin","2"'));
  assert.ok(text.includes('"Lantern","Kitchen open late","","0"'));
  assert.ok(text.includes('"Pier 9","Walk from the L","","0"'));
  assert.doesNotMatch(text, /```vote/);
});

test("a compare block becomes a table with its settings under it, cells quoted and unescaped", () => {
  const { text } = pageToNote(PAGE);
  assert.ok(text.includes('```csv\n"Option","Value","Detail"\n"Grill House","$42","Private room"\n"Lantern","$48","Late | ""kitchen"""\n```\n\n- Limit: 45'));
});

test("steps become a numbered list, versus names its two sides, fields become columns", () => {
  const source = [
    "```steps",
    "- Pick the night | Friday or Saturday",
    "- Book a table",
    "```",
    "",
    "```versus",
    "a: Grill",
    "b: Lantern",
    "- Price: $42 | $48",
    "```",
    "",
    "```places Near the office",
    "- Casa Lola: 1 Main St | big room",
    "  price: $2,850",
    "  kitchen: yes; on the L: no",
    "map: x.png",
    "```",
    "",
  ].join("\n");
  const { text } = pageToNote(source);
  assert.ok(text.includes("1. Pick the night · Friday or Saturday\n2. Book a table"));
  assert.ok(text.includes('"Row","Grill","Lantern"\n"Price","$42","$48"'));
  assert.ok(text.includes('"Name","Address","Detail","Price","Kitchen","On the L"\n"Casa Lola","1 Main St","big room","$2,850","yes","no"'));
  assert.doesNotMatch(text, /Map: x\.png/, "a map the page filled in is not the author's words");
});

test("a block it cannot read whole is kept as written", () => {
  const broken = "```compare broken\n- Grill: $42\nthis is not an item\n```\n";
  const result = pageToNote(broken);
  assert.equal(result.text, broken);
  assert.deepEqual(result.kept, ["compare"]);
  const open = "Words\n\n```stats\n- A: 1\n";
  assert.equal(pageToNote(open).text, open);
});

test("a page with nothing to convert is unchanged, and comment threads stay", () => {
  const plain = "# Plain\n\nJust words.\n\n```js\nconst x = 1;\n```\n\n```comments\nabcd \"words\"\n- 2026-12-01T00:00:00Z Ada: hi\n```\n";
  assert.equal(pageToNote(plain).text, plain);
});

test("the page design skill's stamp goes, and a skill: line of the writer's own stays", () => {
  assert.equal(pageToNote("---\ntitle: A\nskill: pages-e47b7461\n---\n# A\n").text, "---\ntitle: A\n---\n# A\n");
  assert.equal(pageToNote("---\ntitle: A\nskill: baking\n---\n# A\n").text, "---\ntitle: A\nskill: baking\n---\n# A\n");
});
