/**
 * An owner purges a live note's editing history (`src/purgeHistory.js`,
 * `docs/decisions/collaboration.md`, "An owner may purge a note's earlier versions"): the words taken out of a
 * note are no longer anywhere in its history, its Markdown is untouched, and
 * the note stays mergeable from a new document.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - skip the sweep and the kept version still holds the removed words;
 *  - skip the state's delete and its snapshot still holds them (Yjs keeps deleted items, `gc: false`);
 *  - skip the state check after the head's delete and a save that landed meanwhile loses its history.
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import { CollaborationError, commitUpdate, purgeHistory, readDocument, replaceText } from "../src/index.js";
import { KeyedStore, editOf, editedNote } from "./keyedStore.helpers.mjs";

const SECRET = "Sayo's phone is 555-0100";
/** The part of it that shares no letter with "[redacted]", so a character diff keeps none of it in place. */
const NEEDLE = "555-0100";
const HISTORY = ".context/collaboration/";

/** Every character a Yjs snapshot holds in document order, then its deleted ones alone; "" when it is not one. */
function everyItem(base64) {
  try {
    const doc = new Y.Doc({ gc: false });
    Y.applyUpdate(doc, Buffer.from(base64, "base64"));
    const all = [];
    const deleted = [];
    for (let item = doc.getText("note")._start; item; item = item.right) {
      if (!item.content?.str) continue;
      all.push(item.content.str);
      if (item.deleted) deleted.push(item.content.str);
    }
    return `${all.join("")}\n${deleted.join("")}`;
  } catch {
    return "";
  }
}

/** Every string a collaboration record holds, with each base64 Yjs snapshot decoded too. */
function historyText(store) {
  const out = [];
  const walk = (value) => {
    if (typeof value === "string") {
      out.push(value);
      if (value.length >= 16 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)) out.push(everyItem(value));
    } else if (value && typeof value === "object") for (const inner of Object.values(value)) walk(inner);
  };
  for (const [key, object] of store.objects) {
    if (!key.startsWith(HISTORY)) continue;
    out.push(object.text);
    try {
      walk(JSON.parse(object.text));
    } catch {
      // Not JSON: its raw text is already in.
    }
  }
  return out.join("\n");
}

/** A note that once said the secret, and says it no more: the words are gone from the text, not from the history. */
async function redactedNote(store, path = "plan.md") {
  const { documentId, text } = await editedNote(store, path, `# Plan\n\n${SECRET}.\n`);
  const opened = await readDocument(store, path);
  await replaceText(store, path, { expectedEtag: opened.etag, text: "# Plan\n\n[redacted].\n" });
  assert.ok(text.includes(SECRET));
  return documentId;
}

const markdownOf = (store, path) => store.objects.get(store.rows.get(path)).text;

test("a removed phrase is still in the history until it is purged, and then in none of it", async () => {
  const store = new KeyedStore();
  const documentId = await redactedNote(store);
  assert.ok(historyText(store).includes(NEEDLE), "the history keeps deleted words: the reason the purge exists");

  const result = await purgeHistory(store, "plan.md");

  assert.equal(result.purged, true);
  assert.equal(result.documentId, documentId);
  assert.ok(!historyText(store).includes(NEEDLE));
  assert.deepEqual([...store.objects.keys()].filter((key) => key.startsWith(HISTORY) && key.includes(documentId)), []);
  assert.equal(markdownOf(store, "plan.md"), "# Plan\n\n[redacted].\n");
});

test("after a purge the note starts a new document from its Markdown, and two writers still merge", async () => {
  const store = new KeyedStore();
  const old = await redactedNote(store);
  await purgeHistory(store, "plan.md");

  const fresh = await readDocument(store, "plan.md");
  assert.notEqual(fresh.documentId, old);
  assert.equal(fresh.text, "# Plan\n\n[redacted].\n");
  const human = await replaceText(store, "plan.md", { expectedEtag: fresh.etag, text: "# Plan\n\n[redacted].\nHuman line.\n" });
  const agent = await replaceText(store, "plan.md", { expectedEtag: fresh.etag, text: "# Plan\n\n[redacted].\nAgent line.\n" });
  assert.ok(human.text.includes("Human line."));
  assert.ok(agent.text.includes("Human line.") && agent.text.includes("Agent line."));
  assert.ok(!historyText(store).includes(NEEDLE));
});

test("a device still holding the old document is refused, never merged back in", async () => {
  const store = new KeyedStore();
  await editedNote(store, "plan.md", `# Plan\n\n${SECRET}.\n`);
  const held = await readDocument(store, "plan.md");
  await replaceText(store, "plan.md", { expectedEtag: held.etag, text: "# Plan\n\n[redacted].\n" });
  await purgeHistory(store, "plan.md");

  await assert.rejects(
    commitUpdate(store, "plan.md", { documentId: held.documentId, update: editOf(held.update, `# Plan\n\n${SECRET}. Offline line.\n`) }),
    (error) => error instanceof CollaborationError && error.code === "GENERATION_MISMATCH",
  );
  await assert.rejects(
    replaceText(store, "plan.md", { expectedEtag: held.etag, text: `# Plan\n\n${SECRET}.\n` }),
    (error) => error instanceof CollaborationError,
  );
  assert.ok(!markdownOf(store, "plan.md").includes(SECRET));
  assert.ok(!historyText(store).includes(NEEDLE));
});

test("a note filed by its id loses its id head and the old path head that named the same document", async () => {
  const store = new KeyedStore();
  store.noteIds.set("plan.md", "note-1");
  const documentId = await redactedNote(store);
  assert.equal(store.noteHead("note-1").documentId, documentId);

  await purgeHistory(store, "plan.md");

  assert.equal(store.noteHead("note-1"), null);
  assert.equal(store.headAt("plan.md"), null);
  assert.ok(!historyText(store).includes(NEEDLE));
  const fresh = await readDocument(store, "plan.md");
  assert.notEqual(fresh.documentId, documentId);
});

test("a note nothing has edited together has nothing to purge, and starts nothing", async () => {
  const store = new KeyedStore();
  store.seedNote("plan.md", "# Plan\n");
  assert.deepEqual(await purgeHistory(store, "plan.md"), { purged: false });
  assert.deepEqual([...store.objects.keys()].filter((key) => key.startsWith(HISTORY)), []);
});

test("purging twice is safe: the second finds nothing", async () => {
  const store = new KeyedStore();
  await redactedNote(store);
  await purgeHistory(store, "plan.md");
  assert.deepEqual(await purgeHistory(store, "plan.md"), { purged: false });
});

test("a save that lands during the purge keeps its history: the purge is refused and can run again", async () => {
  const store = new KeyedStore();
  const documentId = await redactedNote(store);
  const stateKey = `.context/collaboration/v1/documents/${documentId}.json`;
  const original = store.delete.bind(store);
  let raced = false;
  store.delete = async (key, options) => {
    const answer = await original(key, options);
    if (!raced && key.includes("/heads/")) {
      // Somebody's save commits the state between the head's delete and the state's.
      raced = true;
      const state = store.objects.get(stateKey);
      store.objects.set(stateKey, { etag: `e${++store.sequence}`, text: state.text });
    }
    return answer;
  };

  await assert.rejects(purgeHistory(store, "plan.md"), (error) => error.code === "PURGE_CONFLICT");
  assert.ok(store.objects.has(stateKey), "the state is kept");
  assert.equal(store.headAt("plan.md")?.documentId, documentId, "the head is put back");
  const again = await purgeHistory(store, "plan.md");
  assert.equal(again.purged, true);
  assert.ok(!historyText(store).includes(NEEDLE));
});

test("the purged document's snapshot really held the words: a Yjs read of it finds the deleted item", async () => {
  // Guards the premise: if documents ever stop keeping deleted items, this purge is the wrong tool and the decision says so.
  const store = new KeyedStore();
  const documentId = await redactedNote(store);
  const state = JSON.parse(store.objects.get(`.context/collaboration/v1/documents/${documentId}.json`).text);
  const doc = new Y.Doc({ gc: false });
  Y.applyUpdate(doc, Buffer.from(state.current.snapshot, "base64"));
  const deleted = [];
  let item = doc.getText("note")._start;
  while (item) {
    if (item.deleted && item.content?.str) deleted.push(item.content.str);
    item = item.right;
  }
  assert.ok(deleted.join("").includes("555-0100"));
});
