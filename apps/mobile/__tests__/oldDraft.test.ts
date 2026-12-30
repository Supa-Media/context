import { expect, test } from "@jest/globals";
import { draftOnOpen, handOver, recordWordsIn, withOnlyCopies, type RecordWords } from "../features/offline/oldDraft";

const draft = { path: "a.md", text: "# Trip\none two three ", baseEtag: "c2.doc-1.r2", savedAt: 0 };
const record = (text: string, more: Partial<RecordWords> = {}): RecordWords => ({ documentId: "doc-1", etag: "c2.doc-1.r3", text, unsent: true, ...more });

test.each([
  ["typed on", "# Trip\none two three four "],
  ["cut short in a word", "# Trip\none two threefold "],
  ["front matter put above it", "---\ncreated: 2026-12-25\n---\n# Trip\none two three "],
  ["other spaces and line endings", "# Trip\r\none  two three"],
])("a record holding every word clears the draft: %s", (_, text) => {
  const cut = text.includes("threefold") ? { ...draft, text: "# Trip\none two three" } : draft;
  expect(handOver(cut, record(text))).toBe("clear");
});

test("nothing is cleared without a record, or with one of another note", () => {
  expect(handOver(draft, null)).toBe(draft);
  expect(handOver(draft, record(draft.text, { documentId: "doc-2" }))).toBe(draft);
  expect(recordWordsIn("not json")).toBeNull();
  expect(recordWordsIn(JSON.stringify({ version: 1, documentId: "doc-1", etag: null, snapshot: "", pending: [] }))).toBeNull();
});

test("with no word on what the note joined live sync with, a missing word keeps the draft", () => {
  expect(handOver(draft, record("# Trip\none three "))).toBe(draft);
});

test("a word missing from the record, and from what it took over, keeps the draft and what is known", () => {
  expect(handOver(draft, record("# Trip\none two four five ", { took: "# Trip\none two " }))).toEqual({ ...draft, took: "# Trip\none two " });
});

test("a word met only by chance further on does not count as held", () => {
  const typed = { ...draft, text: "# Trip\none two the " };
  expect(handOver(typed, record("# Trip\none two four and the five "))).toBe(typed);
});

test("words only the draft has go in where they were typed, once", () => {
  expect(withOnlyCopies("# Trip\none two four ", "# Trip\none two three ", ["# Trip\none two four "])).toBe("# Trip\none two three four ");
  expect(withOnlyCopies("one two", "one two three", ["one two"])).toBe("one two three");
});

test("typed after everything was sent, on the version the record is at: the newest, and restored as before", () => {
  const note = { text: "# Trip\none two three four ", etag: "c2.doc-1.r2" };
  expect(draftOnOpen(draft, record(note.text, { unsent: false, etag: "c2.doc-1.r2" }), note)).toBe(draft);
  expect(draftOnOpen(draft, record(note.text, { unsent: false }), note)).toBe("clear");
});

test("a record with words to send goes before the draft's", () => {
  expect(draftOnOpen(draft, record("# Trip\none two four "), { text: "# Trip\n", etag: "c2.doc-1.r2" })).toBe("wait");
});

// No `took`: a draft an older app left, corrected after it was written.
const settledOn = (text: string) => [record(text, { unsent: false }), { text, etag: "c2.doc-1.r3" }] as const;
const left = (text: string) => ({ ...draft, text });

test.each([
  ["a typo fixed", "Meet at teh park. Bring", "Meet at the park. Bring food and water for everyone."],
  ["a short draft corrected at the end", "one teh ", "one the "],
  ["a short draft corrected at the start", "teh end ", "the end "],
  ["punctuation and case", "we go at six Then we", "We go at six. Then we eat."],
  ["a letter put in", "see you tomorow at noon", "see you tomorrow at noon then"],
])("a draft corrected since, with no word on what the note joined with, is cleared: %s", (_, typed, now) => {
  expect(draftOnOpen(left(typed), ...settledOn(now))).toBe("clear");
  expect(handOver(left(typed), record(now))).toBe("clear");
});

test.each([
  ["a letter the record lost", "see you tomorrow at noon", "see you tomorow at noon"],
  ["a letter the record lost in a short draft", "one tomorrow ", "one tomorow "],
  ["another number in a short draft", "one 100 ", "one 1000 "],
  ["a number at the end without a space", "one 100", "one 1000"],
  ["a decimal point only in the draft", "amount 1.5 ", "amount 15 "],
  ["a negative sign only in the draft", "change -10 ", "change 10 "],
  ["an isolated neighbour later in the text", "one teh ", "other one the "],
  ["another number", "we have 100 chairs here", "we have 1000 chairs here"],
  ["another word", "bring the red bag today", "bring the old bag today"],
  ["a word typed between", "one two three four", "one two 3 more four"],
])("the draft is kept: %s", (_, typed, now) => {
  expect(draftOnOpen(left(typed), ...settledOn(now))).not.toBe("clear");
});

test("a sentence only the draft has is still offered, without doubling the word beside it", () => {
  const offered = draftOnOpen(left("One two three. Delete me now please. Four five six."), ...settledOn("One two three. Four five six seven."));
  expect(offered).toMatchObject({ text: "One two three. Delete me now please. Four five six seven." });
});

// A word the other text lacks must not make the words around it look lost, or
// they are put in twice and "Keep mine" writes both.
test.each([
  ["a word only the draft has, between two others", "alpha gamma", "alpha beta gamma", "alpha beta gamma"],
  ["a word added after the only one", "a", "a b", "a b"],
  ["a word added before the only one", "b", "a b", "a b"],
  ["a word added mid-note, after a run", "w1 w2 w3 w4 w5", "w1 w2 zebra w3", "w1 w2 zebra w3 w4 w5"],
  ["words added on both sides of one in the middle", "x one two three y", "x one new two other three y", "x one new two other three y"],
])("shared words are not repeated: %s", (_, text, draft, expected) => {
  for (const corrections of [false, true]) {
    expect(withOnlyCopies(text, draft, [text], corrections)?.trimEnd()).toBe(expected);
  }
});
