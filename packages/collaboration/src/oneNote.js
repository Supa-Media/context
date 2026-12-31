/**
 * Shared editing of a note that is kept on somebody's own computer.
 *
 * The cloud keeps a note's collaboration records beside it, one object each. A computer keeps one record per note
 * (`engine/src/together.rs`), read and written with the note's words in one step, because every step may be a trip
 * over the internet. So the engine here runs in memory, over a store holding only that note: everything is read once,
 * the ordinary engine does its work, and what it made goes back in one write that lands whole or not at all. When
 * somebody else's landed first, all of it is done again from what is there now.
 *
 * Something that knows nothing of this may save the note too (an AI app, a file put back). Its words are taken into
 * the document as an edit first, so nothing typed since is lost and neither are they.
 *
 * `door` is how to ask that computer: `read(which)` and `save(change)`, null where the note changed since.
 */
import { commitUpdate, readDocument } from "./commit.js";
import { eligible } from "./eligibility.js";
import { replaceText } from "./replace.js";
import { writeRevision } from "./records.js";
import { MAX_RETRIES, documentKey, fail, headKey, isObject, parseJson, randomId, revisionEtag, revisionKey } from "./storage.js";
import { docFromSnapshot, withoutDeleted } from "./ydoc.js";
import { markedRevision, wholeMarker } from "./versions.js";

/** The one note in the store. What it is called is the computer's business, and changes without this. */
const NOTE = "note.md";
const RECORD = 1;
/** A document this long is written again without the words deleted from it, or it outgrows what a computer sends. */
const WORN = 800_000;
/** What has to be added before that is tried again: some documents are large without any deleted words. */
const WORN_AGAIN = 250_000;
/** Older versions somebody may still have typed on: the first, and where people last stopped (`commit.js`). */
const KEPT = 24;
/** Most the markers for them take: one grows with how scattered the deletions are. */
const KEPT_LENGTH = 200_000;

function memoryStore(objects) {
  return {
    capabilities: { conditionalWrite: true, conditionalCreate: true },
    async get(key) {
      const held = objects.get(key);
      return held === undefined ? null : { etag: held.etag, text: async () => held.text };
    },
    async put(key, text, { onlyIf = {} } = {}) {
      const held = objects.get(key);
      if (onlyIf.absent === true ? held !== undefined : onlyIf.etagMatches !== undefined && held?.etag !== onlyIf.etagMatches) return null;
      const etag = randomId("m");
      objects.set(key, { text, etag });
      return { etag };
    },
  };
}

/** The store as the record left it, or as a note nobody has edited together has it. */
async function opened({ markdown, record }, renew) {
  const objects = new Map();
  const put = (key, text, etag = "kept") => objects.set(key, { text, etag });
  const held = record === null ? null : parseJson(record, "record");
  if (held === null) {
    put(NOTE, markdown);
    return { objects, state: null, past: { kept: [], compacted: 0 } };
  }
  const { v, head, state, kept = [], compacted = 0 } = held;
  if (v !== RECORD || !isObject(head) || !isObject(state) || !isObject(state.current)) throw fail("CORRUPT_STATE", "the record is of another kind");
  // The words are the note's own and are not kept twice. What the document says is what they were when it was kept.
  const text = docFromSnapshot(state.current.snapshot).getText("note").toString();
  const whole = { ...state, text };
  const past = { kept, compacted };
  if (renew && state.current.snapshot.length > Math.max(WORN, compacted + WORN_AGAIN)) {
    const snapshot = withoutDeleted(state.current.snapshot);
    whole.current = { ...state.current, snapshot };
    // What finds an older version needs the words deleted since. The one people have open now is still found.
    whole.bases = [];
    past.kept = [wholeMarker(state.revision, docFromSnapshot(snapshot))];
    past.compacted = snapshot.length;
  }
  put(NOTE, text, state.rawMarkdownEtag);
  put(await headKey(NOTE), JSON.stringify(head));
  put(documentKey(state.documentId), JSON.stringify(whole));
  return { objects, state: whole, past };
}

/** Words saved by something else, as an edit of the document. */
async function takeIn(store, objects, state, markdown) {
  if (state === null || state.text === markdown) return;
  if (state.deferredUpdates.length > 0) {
    // Typing that waits for typing that never came. Whoever sent it still has it, and sends it again.
    objects.set(documentKey(state.documentId), { text: JSON.stringify({ ...state, deferredUpdates: [] }), etag: "kept" });
  }
  await replaceText(store, NOTE, { expectedEtag: revisionEtag(state.documentId, state.revision), text: markdown, unseen: true });
}

/** The versions the engine kept whole, as markers in place of a copy of the note each. */
function keptIn(objects, documentId, before) {
  const kept = new Map(before.map((marker) => [marker.revision, marker]));
  for (const [key, { text }] of objects) {
    if (!key.startsWith(revisionKey(documentId, "").replace(".json", ""))) continue;
    const { revision, snapshot } = JSON.parse(text);
    if (!kept.has(revision)) kept.set(revision, wholeMarker(revision, docFromSnapshot(snapshot)));
  }
  const [first, ...later] = kept.values();
  let [room, count] = [KEPT_LENGTH, KEPT - 1];
  const newest = later.reverse().filter(({ marker }) => (room -= marker.length) >= 0 && (count -= 1) >= 0);
  return first === undefined ? [] : [first, ...newest.reverse()];
}

async function recordOf(objects, documentId, { kept, compacted }) {
  const { text: _text, ...state } = JSON.parse(objects.get(documentKey(documentId)).text);
  return JSON.stringify({ v: RECORD, head: JSON.parse(objects.get(await headKey(NOTE)).text), state, kept: keptIn(objects, documentId, kept), ...(compacted > 0 ? { compacted } : {}) });
}

async function putBack(store, state, marker) {
  const current = { documentId: state.documentId, generation: state.generation, rawMarkdownEtag: state.rawMarkdownEtag, snapshot: state.current.snapshot };
  const found = markedRevision({ bases: [marker] }, { value: current }, marker.revision);
  if (found !== null) await writeRevision(store, found.value);
}

/** `work` on the note as it is now, kept on that computer before it is answered. */
async function onTheNote(door, which, work, renew = false) {
  let asked = which;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
    const read = await door.read(asked);
    const { node, markdown, from, record } = read;
    asked = { id: node.id };
    if (node.kind !== "note" || !eligible(node.path, markdown)) throw fail("INELIGIBLE_DOCUMENT", "document is not eligible for collaboration");
    const { objects, state, past } = await opened(read, renew);
    const store = memoryStore(objects);
    await takeIn(store, objects, state, markdown);
    const result = await work(store, node, { state, kept: past.kept });
    const words = objects.get(NOTE).text;
    const now = await recordOf(objects, result.documentId, past);
    const answer = { ...result, rawEtag: result.etag };
    delete answer.unchangedMarkdownEtag;
    if (now === record && words === markdown) return { node, result: answer };
    const saved = await door.save({
      id: node.id, expected: node.version, from, etag: result.etag, document: result.documentId, record: now,
      ...(words === markdown ? {} : { markdown: words }),
    });
    if (saved !== null) return { node: saved, result: answer, ...(words === markdown ? {} : { before: markdown }) };
  }
  throw fail("CONCURRENT_WRITE", "the note kept changing");
}

/** The shared document, begun here where the note had none. `which` names the note by id, path or document. */
export const readOneNote = (door, which) => onTheNote(door, which, (store) => readDocument(store, NOTE), true);

export const commitOneNote = (door, which, { documentId, update }) =>
  onTheNote(door, which, (store) => commitUpdate(store, NOTE, { documentId, update }));

/** `expectedEtag` may also be the version the computer itself gives a note nobody has edited together. */
export const replaceOneNote = (door, which, { expectedEtag, text, unseen }) =>
  onTheNote(door, which, async (store, node, { state, kept }) => {
    const own = expectedEtag === `${node.id}-${node.version}`;
    const base = own ? (await readDocument(store, NOTE)).etag : expectedEtag;
    // Typed on a version from before the ones the document itself can still find.
    const older = state === null ? undefined : kept.find(({ revision }) => base === revisionEtag(state.documentId, revision));
    if (older !== undefined && base !== revisionEtag(state.documentId, state.revision)) await putBack(store, state, older);
    return await replaceText(store, NOTE, { expectedEtag: base, text, ...(unseen === true ? { unseen: true } : {}) });
  });

/**
 * What an app asks about a note, answered: its shared document, an update to it, or words to put in place of its own.
 * The gateway asks this for a note on another computer, and the app on the computer that keeps it (`{path, documentId,
 * update, replacement}`, as `/collaboration` takes them).
 */
export async function answerOneNote(door, { path, documentId, update, replacement }) {
  if (replacement !== undefined) {
    const document = /^c2\.([A-Za-z0-9-]+)\./.exec(replacement.expectedEtag)?.[1];
    return await replaceOneNote(door, { path, ...(document === undefined ? {} : { document }) }, replacement);
  }
  // Typed offline before the note was moved or renamed: it is still that note's.
  if (update !== undefined) return await commitOneNote(door, { path, document: documentId }, { documentId, update });
  return await readOneNote(door, { path });
}
