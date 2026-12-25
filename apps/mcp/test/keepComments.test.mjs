/**
 * What a whole-note save keeps of a note's comments, as text (`src/notes/keepComments.js`, SUPA-420). The same rule
 * through each door is `wholeSaveComments.test.mjs`.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - take a thread's words from its header instead of the marked text: the long and multi-line words;
 *  - place on one match in the new text alone: "Fix the date";
 *  - drop the whole-word check: "update";
 *  - keep every line of the save's copy beside the stored ones: the reworded reply.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import comments from "../../../packages/shared/src/comments.cjs";
import mockPins from "../../../packages/shared/src/mockPins.cjs";
import { keepComments } from "../src/notes/keepComments.js";

const { addThread, appendEvent, applyChanges, findAnchors, parseComments, stripComments } = comments;
const AT = "2026-12-01T10:00:00Z";
const LATER = "2026-12-01T11:00:00Z";

function thread(text, id, quote, more = {}) {
  const made = addThread(text, { quote, author: "@nora", body: `about ${id}`, at: AT, id, ...more });
  assert.equal(made.error, undefined);
  return applyChanges(text, made.changes);
}
function event(text, id, kind, body, author = "Codex") {
  const made = appendEvent(text, { thread: id, kind, author, body, at: LATER });
  assert.equal(made.error, undefined);
  return applyChanges(text, made.changes);
}
const said = (text) => parseComments(text).threads.map(({ id, quote, status, events }) => ({ id, quote, status, events: events.map(({ at, author, kind, text: words }) => ({ at, author, kind, words })) }));
const wordsOf = (text, id) => {
  const at = findAnchors(text).get(id);
  return at ? stripComments(text.slice(at.from, at.to)) : null;
};
const TEXT = "---\ntitle: Launch\n---\n\n# Launch\n\nWe ship on Friday.\n\nThe price is five.\n";
const ONE = event(thread(TEXT, "aaaa", "ship on Friday"), "aaaa", "comment", "why Friday?");
const TWO = thread(ONE, "bbbb", "price is five");

test("a save that left the comments alone, or a note with none, is stored as it was sent", () => {
  assert.equal(keepComments(TWO, TWO), null);
  assert.equal(keepComments(TWO, TWO.replace("# Launch", "# Launch plan")), null);
  assert.equal(keepComments(TEXT, "gone"), null);
  assert.equal(keepComments("a note that shows a ` ```comments ` block inline", ""), null);
  // The words were edited inside their markers: the thread still has its place.
  assert.equal(keepComments(TWO, TWO.replace("ship on Friday<", "ship on Monday<")), null);
  const orphan = TWO.replace("<!--/c:aaaa-->", "");
  assert.equal(keepComments(orphan, orphan), null, "a note stored with half a marker saves back unchanged");
});

test("lines added to a thread by the save are kept as they are", () => {
  const more = event(event(TWO, "aaaa", "comment", "typed by hand"), "bbbb", "resolved");
  assert.equal(keepComments(TWO, more), null);
});

test("left out whole: every thread and reply is back, on its words", () => {
  const next = TEXT.replace("# Launch", "# Launch plan");
  const kept = keepComments(TWO, next);
  assert.deepEqual({ threads: kept.threads, unplaced: kept.unplaced }, { threads: 2, unplaced: 0 });
  assert.deepEqual(said(kept.text), said(TWO));
  assert.equal(kept.text, TWO.replace("# Launch", "# Launch plan"), "byte for byte the note with its comments");
  assert.equal(keepComments(TWO, kept.text), null);
});

test("the block came back without its markers: they go back round the words", () => {
  const next = TWO.replace(/<!--\/?c:[a-z]{4}-->/g, "");
  const kept = keepComments(TWO, next);
  assert.equal(kept.text, TWO);
  assert.equal(kept.threads, 2);
  // Half a pair is no place: the leftover goes and the pair is put back.
  assert.equal(keepComments(TWO, TWO.replace("<!--c:aaaa-->", "")).text, TWO);
  assert.equal(keepComments(TWO, TWO.replace("<!--/c:aaaa-->", "")).text, TWO);
});

test("words that are gone leave the thread without a place, and it is counted", () => {
  const kept = keepComments(TWO, "# Launch\n\nThe price is five.\n");
  assert.deepEqual(said(kept.text), said(TWO));
  assert.deepEqual({ threads: kept.threads, unplaced: kept.unplaced }, { threads: 2, unplaced: 1 });
  assert.equal(wordsOf(kept.text, "aaaa"), null);
  assert.equal(wordsOf(kept.text, "bbbb"), "price is five");
  // Without a place it stays so, though its words come back, and is not counted as losing them again.
  const again = keepComments(kept.text, TEXT);
  assert.equal(wordsOf(again.text, "aaaa"), null);
  assert.equal(again.unplaced, 0);
});

test("never guessed: words there twice, before or after", () => {
  const list = "# List\n\n- Fix the date on page one\n- Fix the date on page two\n";
  const second = thread(list, "dddd", "Fix the date", { occurrence: 2 });
  const kept = keepComments(second, "# List\n\n- Fix the date on page one\n");
  assert.equal(wordsOf(kept.text, "dddd"), null, "it would have moved to the first line");
  assert.equal(kept.unplaced, 1);
  const once = keepComments(ONE, `${TEXT}\nWe ship on Friday, again.\n`);
  assert.equal(wordsOf(once.text, "aaaa"), null);
  assert.equal(once.unplaced, 1);
  const word = thread("Set the date now.\n", "eeee", "date");
  assert.equal(wordsOf(keepComments(word, "An update follows.\n").text, "eeee"), null, "not the date inside update");
  assert.equal(wordsOf(keepComments(word, "The date is set.\n").text, "eeee"), "date");
  const code = keepComments(word, "Run `date` now.\n");
  assert.equal(wordsOf(code.text, "eeee"), null);
  assert.ok(code.text.includes("`date`"), "no marker inside code");
});

test("the words in the front matter or in a comment are not the words in the text", () => {
  const titled = thread("---\ntitle: Pricing\n---\n\n# Pricing\n\nFive.\n", "ffff", "Pricing", { body: "Pricing is a dull word" });
  const kept = keepComments(titled, "---\ntitle: Pricing\n---\n\n# Pricing\n\nSix.\n");
  assert.equal(wordsOf(kept.text, "ffff"), "Pricing");
  assert.ok(kept.text.startsWith("---\ntitle: Pricing\n---\n"));
});

test("long words, and words across lines, are found whole", () => {
  const long = `Start ${"of a long sentence ".repeat(20)}end.`;
  const lines = "first line of it\nsecond line of it";
  const text = `# Long\n\n${long}\n\n${lines}\n\nTail.\n`;
  const both = thread(thread(text, "long", long), "span", lines);
  assert.ok(parseComments(both).threads[0].quote.length <= 200);
  const kept = keepComments(both, text.replace("Tail.", "Another tail."));
  assert.equal(wordsOf(kept.text, "long"), long);
  assert.equal(wordsOf(kept.text, "span"), lines);
  assert.equal(kept.unplaced, 0);
});

test("one thread of two, or one reply of two, comes back", () => {
  const block = TWO.indexOf("\nbbbb ");
  const noSecond = `${TWO.slice(0, block)}\`\`\`\n`;
  const kept = keepComments(TWO, noSecond);
  assert.deepEqual(said(kept.text), said(TWO));
  assert.equal(kept.threads, 1);
  const noReply = TWO.replace(/^- .* Codex: why Friday\?\n/m, "");
  assert.notEqual(noReply, TWO);
  assert.equal(keepComments(TWO, noReply).text, TWO);
});

test("a changed line is replaced by the stored one, with no second copy", () => {
  for (const [from, to] of [["why Friday?", "why not Monday?"], ["Codex: why", "@sam: why"], [`${LATER} Codex`, "2026-12-02T09:00:00Z Codex"], ["why Friday?", "why Friday?\n    and a line it never said"], ['"ship on Friday"', '"something else"']]) {
    const changed = TWO.replace(from, to);
    assert.notEqual(changed, TWO);
    assert.equal(keepComments(TWO, changed).text, TWO, to);
  }
});

test("a new reply beside a changed one stays, after the stored lines", () => {
  const next = event(TWO.replace("why Friday?", "why not Monday?"), "aaaa", "comment", "typed by hand", "@sam").replace(`${LATER} @sam`, "2026-12-03T09:00:00Z @sam");
  const [first] = said(keepComments(TWO, next).text);
  assert.deepEqual(first.events.map((each) => each.words), ["about aaaa", "why Friday?", "typed by hand"]);
});

test("a thread given another id is put back under its own, with no second copy", () => {
  const kept = keepComments(TWO, TWO.replaceAll("aaaa", "zzzz").replace("about zzzz", "about aaaa"));
  assert.deepEqual(said(kept.text), said(TWO));
  assert.ok(!kept.text.includes("zzzz"));
  assert.equal(wordsOf(kept.text, "aaaa"), "ship on Friday");
});

test("a resolved thread stays resolved, and its lines keep their order", () => {
  const resolved = event(TWO, "aaaa", "resolved");
  assert.equal(said(keepComments(resolved, TEXT).text)[0].status, "resolved");
  assert.equal(keepComments(resolved, TWO).text, resolved);
  const reopened = appendEvent(resolved, { thread: "aaaa", kind: "reopened", author: "@nora", at: "2026-12-02T10:00:00Z" });
  const open = applyChanges(resolved, reopened.changes);
  const rows = open.split("\n");
  const at = rows.findIndex((row) => row.endsWith(" resolved"));
  [rows[at], rows[at + 1]] = [rows[at + 1], rows[at]];
  assert.equal(keepComments(open, rows.join("\n")).text, open);
});

test("a pin and a suggested edit are kept, and a pin has no words to lose", () => {
  const pin = mockPins.addPin(TWO, { embed: "checkout.html", x: 0.4, y: 0.3, hash: "9f2c1a7b", author: "@nora", body: "bigger", at: AT, id: "pppp" });
  const pinned = event(applyChanges(TWO, pin.changes), "bbbb", "suggestion", "price is six", "Tex");
  const kept = keepComments(pinned, TEXT);
  assert.equal(kept.text, pinned);
  assert.deepEqual({ threads: kept.threads, unplaced: kept.unplaced }, { threads: 3, unplaced: 0 });
  assert.deepEqual(mockPins.parsePins(kept.text), mockPins.parsePins(pinned));
  assert.equal(parseComments(kept.text).threads[1].pending.text, "price is six");
  assert.equal(keepComments(pinned, pinned.replace("0.4000", "0.9000")).text, pinned, "a moved pin goes back");
});

test("an emptied note keeps its threads", () => {
  const kept = keepComments(TWO, "");
  assert.deepEqual(said(kept.text), said(TWO));
  assert.ok(kept.text.startsWith("```comments\n"));
  assert.equal(kept.unplaced, 2);
});

test("the block is never swallowed: by an open code fence, a cut block, or an empty one after it", () => {
  for (const next of ["# Launch\n\n```js\nlet a = 1;", TWO.slice(0, -5), `${TWO}\n\`\`\`comments\n\`\`\`\n`, TWO.slice(0, TWO.indexOf("why Friday?"))]) {
    const kept = keepComments(TWO, next);
    assert.deepEqual(said(kept.text), said(TWO), next);
    assert.equal(kept.text.match(/^`{3,}comments/gm).length, 1);
  }
  assert.ok(keepComments(TWO, "```js\nlet a = 1;").text.endsWith("```js\nlet a = 1;"));
});

test("threads in an earlier block, which the parser does not show, are not lost either", () => {
  const two = `${ONE}\n\`\`\`comments\nbbbb "price is five"\n- ${AT} @nora: about bbbb\n\`\`\`\n`;
  assert.equal(keepComments(two, two), null);
  assert.deepEqual(said(keepComments(two, TEXT).text).map((each) => each.id), ["aaaa", "bbbb"]);
});

test("whatever a save does to the block, every stored thread is back whole and nothing else in the text moves", () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const stored = event(event(TWO, "bbbb", "comment", "two\nlines"), "bbbb", "resolved");
  const own = (text) => stripComments(text).replace(/\s+/g, " ").trim();
  for (let round = 0; round < 3000; round += 1) {
    const block = stored.indexOf("```comments");
    const rows = stored.slice(block).split("\n").slice(1, -2);
    for (let cut = random(4); cut >= 0; cut -= 1) {
      const at = random(rows.length || 1);
      if (random(3) === 0) rows.splice(at, 1);
      else if (random(2)) rows.splice(at, 0, rows[random(rows.length || 1)] ?? "");
      else rows[at] = `${rows[at] ?? ""}`.slice(random(12));
    }
    const body = stored.slice(0, block).replace(/<!--\/?c:[a-z]{4}-->/g, (mark) => (random(3) === 0 ? "" : mark));
    const next = random(5) === 0 ? body : `${body}\`\`\`comments\n${rows.join("\n")}\n\`\`\`\n`;
    const kept = keepComments(stored, next);
    const text = kept?.text ?? next;
    for (const was of said(stored)) {
      const now = said(text).filter((each) => each.id === was.id);
      assert.equal(now.length, 1, next);
      const left = now[0].events.map((each) => JSON.stringify(each));
      let from = -1;
      for (const each of was.events) assert.ok((from = left.indexOf(JSON.stringify(each), from + 1)) !== -1, next);
    }
    assert.equal(own(text), own(next));
    assert.equal(keepComments(stored, text), null, "a second save of it changes nothing");
  }
});
