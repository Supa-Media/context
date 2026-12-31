// A note on somebody's own computer, edited together: one record, one write, and nobody's words lost.
import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import { commitOneNote, readOneNote, replaceOneNote } from "../src/index.js";

/** The computer, with the rules of `engine/src/together.rs`. */
function computer(markdown = "one two") {
  const note = { version: 1, markdown, from: 0, record: null, document: null, saves: [], reads: 0, race: null, path: "a.md" };
  const node = () => ({ id: "n-1", kind: "note", path: note.path, version: note.version });
  return Object.assign(note, {
    async read() {
      note.reads += 1;
      return { node: node(), markdown: note.markdown, from: note.from, record: note.record };
    },
    async save(change) {
      const race = note.race;
      note.race = null;
      race?.();
      if (change.expected !== note.version || change.from !== note.from) return null;
      note.saves.push(change);
      if (change.markdown !== undefined) Object.assign(note, { markdown: change.markdown, version: note.version + 1 });
      Object.assign(note, { from: note.from + 1, record: change.record, document: change.document });
      return node();
    },
    plainly(words) {
      Object.assign(note, { markdown: words, version: note.version + 1 });
    },
  });
}
const WHICH = { path: "a.md" };
const b64 = (bytes) => Buffer.from(bytes).toString("base64");
function editor({ documentId, update }) {
  const doc = new Y.Doc({ gc: false });
  Y.applyUpdate(doc, Buffer.from(update, "base64"));
  const type = (run) => {
    const before = Y.encodeStateVector(doc);
    run(doc.getText("note"));
    return { documentId, update: b64(Y.encodeStateAsUpdate(doc, before)) };
  };
  return { doc, type, text: () => doc.getText("note").toString() };
}

test("the first look begins the document and changes no words, and the next writes nothing", async () => {
  const mac = computer();
  const { result } = await readOneNote(mac, WHICH);
  assert.equal(result.text, "one two");
  assert.equal(mac.saves.length, 1);
  assert.equal(mac.saves[0].markdown, undefined);
  const again = (await readOneNote(mac, WHICH)).result;
  assert.deepEqual([again.documentId, again.etag, again.update], [result.documentId, result.etag, result.update]);
  assert.equal(mac.saves.length, 1);
});

test("two people typing at once both land, in one read and one write each", async () => {
  const mac = computer();
  const first = (await readOneNote(mac, WHICH)).result;
  const [a, b] = [editor(first), editor(first)];
  const fromA = a.type((text) => text.insert(0, "A "));
  const fromB = b.type((text) => text.insert(text.length, " B"));
  mac.reads = 0;
  await commitOneNote(mac, WHICH, fromA);
  assert.equal(mac.reads, 1);
  const { result, before } = await commitOneNote(mac, WHICH, fromB);
  assert.equal(result.text, "A one two B");
  assert.equal(before, "A one two");
  assert.equal(mac.markdown, "A one two B");
  // An answer that was lost, sent again.
  assert.equal((await commitOneNote(mac, WHICH, fromB)).result.text, "A one two B");
  assert.equal(mac.version, 3);
});

test("a change that lands in between is built on and not over", async () => {
  const mac = computer();
  const first = (await readOneNote(mac, WHICH)).result;
  const typed = editor(first).type((text) => text.insert(0, "A "));
  mac.race = () => mac.plainly("one two three");
  assert.equal((await commitOneNote(mac, WHICH, typed)).result.text, "A one two three");
});

test("words an AI app saved are kept, and so is what somebody was typing", async () => {
  const mac = computer("one\ntwo\n");
  const first = (await readOneNote(mac, WHICH)).result;
  const me = editor(first);
  const typed = me.type((text) => text.insert(3, " mine"));
  mac.plainly("one\ntwo\nthree\n");
  assert.equal((await commitOneNote(mac, WHICH, typed)).result.text, "one mine\ntwo\nthree\n");
  const now = (await readOneNote(mac, WHICH)).result;
  assert.equal(now.documentId, first.documentId);
  Y.applyUpdate(me.doc, Buffer.from(now.update, "base64"));
  assert.equal(me.text(), "one mine\ntwo\nthree\n");
});

test("typing that waits for missing typing never stands in the way of other words", async () => {
  const mac = computer();
  const me = editor((await readOneNote(mac, WHICH)).result);
  const missing = me.type((text) => text.insert(0, "x"));
  const later = me.type((text) => text.insert(1, "y"));
  const waiting = (await commitOneNote(mac, WHICH, later)).result;
  assert.deepEqual([waiting.applied, waiting.pendingDependencies], [false, true]);
  mac.plainly("one two!");
  assert.equal((await commitOneNote(mac, WHICH, missing)).result.text, "xone two!");
  assert.equal((await commitOneNote(mac, WHICH, later)).result.text, "xyone two!");
});

test("a whole text goes over the version it was typed on, whichever name that version had", async () => {
  const mac = computer("one\ntwo\n");
  const { result } = await replaceOneNote(mac, WHICH, { expectedEtag: "n-1-1", text: "one\ntwo\nthree\n" });
  assert.equal(mac.markdown, "one\ntwo\nthree\n");
  await commitOneNote(mac, WHICH, editor(result).type((text) => text.insert(0, "zero\n")));
  const merged = await replaceOneNote(mac, WHICH, { expectedEtag: result.etag, text: "one\ntwo\nthree\nfour\n" });
  assert.equal(merged.result.text, "zero\none\ntwo\nthree\nfour\n");
  await assert.rejects(replaceOneNote(mac, WHICH, { expectedEtag: "n-1-1", text: "over" }), { code: "BASE_MISSING" });
});

test("a drawing or a locked note has no shared document, and another document's typing is refused", async () => {
  const drawing = Object.assign(computer(), { path: "a.excalidraw.md" });
  await assert.rejects(readOneNote(drawing, WHICH), { code: "INELIGIBLE_DOCUMENT" });
  await assert.rejects(readOneNote(computer("---\ncontext_encryption: v1\n---\nx"), WHICH), { code: "INELIGIBLE_DOCUMENT" });
  const mac = computer();
  const other = editor((await readOneNote(computer(), WHICH)).result).type((text) => text.insert(0, "x"));
  await readOneNote(mac, WHICH);
  await assert.rejects(commitOneNote(mac, WHICH, other), { code: "GENERATION_MISMATCH" });
  assert.equal(mac.markdown, "one two");
});

test("the record holds the words once", async () => {
  const mac = computer("a sentence nobody else would write");
  await readOneNote(mac, WHICH);
  assert.equal(mac.record.includes("a sentence nobody"), false);
});

test("a note rewritten for months does not outgrow the computer's one answer", async () => {
  const mac = computer("");
  const me = editor((await readOneNote(mac, WHICH)).result);
  await commitOneNote(mac, WHICH, me.type((text) => text.insert(0, "gone ".repeat(160_000))));
  await commitOneNote(mac, WHICH, me.type((text) => (text.delete(0, text.length), text.insert(0, "kept"))));
  assert.ok(mac.record.length > 800_000);
  const before = mac.document;
  const typing = me.type((text) => text.insert(2, "-"));
  const open = (await readOneNote(mac, WHICH)).result;
  const other = editor(open);
  assert.ok(mac.record.length < 2_000);
  // The same document: what was being typed in it still lands, where it was typed.
  assert.equal(mac.document, before);
  assert.equal((await commitOneNote(mac, WHICH, typing)).result.text, "ke-pt");
  // Words typed whole on the version that was open when the deleted ones went.
  assert.equal((await replaceOneNote(mac, WHICH, { expectedEtag: open.etag, text: "kept up" })).result.text, "ke-pt up");
  const late = other.type((text) => text.insert(text.length, "!"));
  assert.equal((await commitOneNote(mac, WHICH, late)).result.text, "ke-pt up!");
  Y.applyUpdate(me.doc, Buffer.from(late.update, "base64"));
  assert.equal(me.text().includes("ke-pt"), true);
});

test("a note that is large without deleted words is not written again at every look", async () => {
  const mac = computer("");
  const me = editor((await readOneNote(mac, WHICH)).result);
  await commitOneNote(mac, WHICH, me.type((text) => text.insert(0, "words ".repeat(120_000))));
  await readOneNote(mac, WHICH);
  const saves = mac.saves.length;
  await readOneNote(mac, WHICH);
  assert.equal(mac.saves.length, saves);
});

test("words typed before the document arrived go in however much was saved since", async () => {
  const mac = computer("one\ntwo\n");
  const first = (await readOneNote(mac, WHICH)).result;
  const me = editor(first);
  for (let i = 0; i < 20; i += 1) await commitOneNote(mac, WHICH, me.type((text) => text.insert(text.length, `${i}\n`)));
  const { result } = await replaceOneNote(mac, WHICH, { expectedEtag: first.etag, text: "one\nmine\ntwo\n" });
  assert.match(result.text, /^one\nmine\ntwo\n0\n[^]*19\n$/);
  // Kept as a few dozen bytes and never as another copy of the note.
  assert.equal(JSON.parse(mac.record).kept.length, 1);
  assert.equal(mac.record.includes('"one\\ntwo'), false);
});
