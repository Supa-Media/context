/**
 * Notes as the caller of one action may use them (SUPA-542, `docs/decisions/app-and-console/gateway-app-folders.md`):
 * the few calls an app needs to read and save, already bound to who is asking. Every one runs Context's own read or
 * save, so the caller's access, the etag, the audit line and every save rule hold. Sealing, sessions and scopes stay in
 * here, and so do the words a tool's answer wraps a note in: an app gets text and an etag.
 *
 *  - `sees(path)`: whether the caller may open it.
 *  - `seenAlike(paths, tier)`: whether the caller may open them all and each is seen by exactly `tier`, "team" or
 *    "private": what one says may then be repeated in another. False for a note shared any other way.
 *  - `read(path)`: `{path, text, etag, kind, sealed}` as `read_note` gives it, with `path` where the note is now, since it may have
 *    moved. `kind` is null, or "drawing", whose `text` is null since no app may write one back. A sealed note the
 *    caller may open comes opened, with `sealed` true: its text belongs in no other note. `{problem}` where it is
 *    there and can't be read; null where it isn't there or isn't the caller's to see, which are never told apart.
 *  - `stored(path)`: `{text, etag, sealed}`, the text as saved and nothing else, for a sheet or a quick look; `text` is
 *    null while `sealed`. Null as for `read`. It throws where storage can't answer.
 *  - `sealed(text)`: whether text handed over by a save is a sealed note's.
 *  - `save({path, text, etag, create, exists, summary, holds})`: `{answer}` once saved, else `{problem, conflict}`, with
 *    `conflict` true only where the note changed or is there already. `etag` is the one it was read at. With `create`
 *    nothing may be there, and `exists` is what to say if something is. `holds(text)` refuses the save when the text as it
 *    is about to be kept fails it. `answer` is the save's own answer, to give back or add to.
 *  - `taken(paths)`: a Set of those names the tree already holds, seen by the caller or not: ask `sees` before saying so.
 *    It throws where the tree can't answer.
 *  - `answer(text)` and `refuse(text)`: what the tool says.
 *
 * `own` is the binding's: how this action's saves differ (`tools/notes/write.js`). An app never sees it.
 */

import { isDrawingPath } from "../../../../packages/drawings/src/excalidraw.js";
import { isEncryptedNote } from "../encryption.js";
import { canSee, effectiveVisibility } from "../privacy/engine.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { toolReadNote } from "../tools/notes/read.js";
import { toolWriteNote } from "../tools/notes/write.js";
import { toolError, toolText } from "../tools/results.js";
import { takenInTree } from "../tree/names.js";

const wordsOf = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");

export function notesAs({ store, scope, rules, overrides }, own = {}) {
  const sees = (path) => canSee(path, scope, rules, overrides);
  return Object.freeze({
    sees,
    seenAlike: (paths, tier) => ["team", "private"].includes(tier)
      && paths.every((path) => sees(path) && effectiveVisibility(path, rules, overrides) === tier),
    sealed: isEncryptedNote,
    async read(path) {
      const result = await toolReadNote(store, scope, rules, overrides, path);
      if (result?.isError) return /not found|^no note/i.test(wordsOf(result)) ? null : { problem: wordsOf(result) };
      const { opened } = result ?? {};
      const etag = /^etag: (\S+)/.exec(wordsOf(result))?.[1];
      if (!opened || !etag) return { problem: "that note could not be read" };
      const kind = isDrawingPath(opened.path) && !opened.encrypted ? "drawing" : null;
      return { path: opened.path, text: kind === null ? opened.text : null, etag, kind, sealed: opened.encrypted === true };
    },
    async stored(path) {
      const found = sees(path) ? await getWithLegacyFallback(store, path) : null;
      if (!found) return null;
      const text = await found.text();
      const sealed = isEncryptedNote(text);
      return { text: sealed ? null : text, etag: found.etag, sealed };
    },
    async save({ path, text, etag, create = false, exists, summary, holds }) {
      const result = await toolWriteNote(store, scope, rules, overrides, {
        path, content: text, ...(etag ? { expected_etag: etag } : {}), ...(summary ? { summary } : {}),
      }, {
        ...own, ...(create ? { mustCreate: true } : {}), ...(exists ? { alreadyExists: exists } : {}), ...(holds ? { requirePrepared: holds } : {}),
      });
      if (!result?.isError) return { answer: result };
      return { problem: wordsOf(result), conflict: /^conflict/i.test(wordsOf(result)) };
    },
    taken: async (paths) => (await takenInTree(store, paths)).files,
    answer: toolText,
    refuse: toolError,
  });
}
