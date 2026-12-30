/**
 * `ws.links.save`: a note's links corrected in one save, kept only if nothing the repair read has changed since
 * (`linkSweep.js` `holds`): not the text, not a link left alone meanwhile, not a move the log could not take.
 *
 * What is kept of the note's links lands in the same storage transaction as its text, numbered as the repair read the
 * log. So a move made while the repair worked is still ahead of it, and the next pass follows it.
 *
 * And no reader of the note may be shown where a note they may not open has gone. The repair judged that when it chose
 * the links; access can change before the save, so it is judged again here, by the rules held at that moment.
 */

import { eligible, readDocument, replaceText } from "@context/collaboration";
import { etagHex } from "../../../../packages/shared/src/texContract/objectEtag.cjs";
import { isEncryptedNote } from "../encryption/format.js";
import { canSee, effectiveVisibility } from "../privacy/engine.js";
import { placeOf, writeRecord } from "./linkNumbers.js";
import { moveReplay, readerReaches } from "../moves/linkReplay.js";
import { rowsPast } from "./moveLog.js";
import { parsedRules } from "./parsedRules.js";
import { recordVersion, serveInObject } from "./collabReplace.js";

class Refused extends Error {
  constructor(answer) {
    super("not saved");
    this.answer = answer;
  }
}

/** Those of `targets`, as they stood at `tip`, that not everyone who reads the note at `place` may open now. */
function hidden(store, place, targets, tip) {
  const held = store.rows.rules("member");
  if (held === null) return targets;
  const { rules, overrides } = parsedRules(held);
  const replay = moveReplay(rowsPast(store.sql, tip));
  const reader = effectiveVisibility(place, rules, overrides);
  return targets.filter((path) => {
    const here = replay.forward(path, tip);
    return typeof here !== "string" || !canSee(here, "private", rules, overrides, null) || !readerReaches(reader, effectiveVisibility(here, rules, overrides), null);
  });
}

export async function serveLinkSave(store, fields) {
  const { key, tip, text, targets } = fields;
  const { sweep, busy } = store.moveLinks;
  const stands = () => {
    if (busy()) throw new Refused({ saved: false, reason: "behind" });
    const path = placeOf(store.sql, key);
    if (path === null || !sweep.holds(fields)) throw new Refused({ saved: false, reason: "changed" });
    const blocked = hidden(store, path, targets, tip);
    if (blocked.length > 0) throw new Refused({ saved: false, reason: "readers", blocked });
    return path;
  };
  const keep = () => writeRecord(store.sql, key, { ...fields.record, links: new Map(fields.record.links) });
  try {
    const path = stands();
    const before = new TextDecoder().decode(store.objects.get(key, {}).body ?? new Uint8Array(0));
    if (isEncryptedNote(before)) throw new Refused({ saved: false, reason: "sealed" });
    const call = { ...fields, path, noteId: key.slice("notes/".length, -".md".length), record: { at: Date.now() } };
    if (!eligible(path, before)) {
      // A note no one edits together: its text alone, against the version read.
      const bytes = new TextEncoder().encode(text);
      const etag = etagHex(bytes);
      store.transact(() => {
        stands();
        store.objects.putPrepared(key, bytes, etag, { onlyIf: { etagMatches: fields.etag } });
        keep();
      });
      recordVersion(store, call, { etag, size: bytes.byteLength });
      return { saved: true, path, writes: [{ key, body: text, etag, size: bytes.byteLength }], deletes: [] };
    }
    // An edit its history took and its Markdown does not show yet: landed as it is, and the links wait for the next pass.
    let ahead = false;
    const answer = await serveInObject(
      store,
      call,
      async (engine) => {
        const document = await readDocument(engine, path);
        ahead = document.text !== before;
        return ahead ? document : await replaceText(engine, path, { documentId: document.documentId, expectedEtag: document.etag, onlyCurrent: true, text });
      },
      {
        // Links are corrected in any note, a memo or a seat's own among them, whoever may write there.
        judged: false,
        transact: (land) =>
          store.transact(() => {
            if (!ahead) stands();
            land();
            if (!ahead) keep();
          }),
      },
    );
    if (answer.served !== true || answer.error) throw new Refused({ saved: false, reason: "changed" });
    return { saved: !ahead, ...(ahead ? { reason: "changed" } : {}), path, writes: answer.writes, deletes: answer.deletes };
  } catch (error) {
    if (error instanceof Refused) return error.answer;
    throw error;
  }
}
