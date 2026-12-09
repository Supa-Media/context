/**
 * Filling a Tex sign-up's starter notes from that person's own about note (SUPA-205; the words and the reading are
 * `packages/shared/src/starterNotes.cjs`).
 *
 * Runs after a save of the person's `tex/about.md`. "What I'm working on" and "People" are filled only while each is
 * still exactly the Tex starter that was laid down: once the person typed a word into one, or deleted or moved it, it
 * is theirs and never touched again. Only items in the person's own words fill it ("you said so", "from your
 * texts"); nothing Tex noticed, nothing anybody else said. The fill rides the note's own save path, the editing
 * engine where the note has one, holding the version it read, so an edit that lands first wins.
 *
 * Never fails the about note's save: every refusal is a skip.
 */
import { eligible as collaborationEligible, supported as collaborationSupported } from "@context/collaboration";
import {
  STARTERS,
  filledStarter,
  isUntouchedTexStarter,
  starterFillFromAbout,
} from "../../../../packages/shared/src/starterNotes.cjs";
import { ABOUT_ME_PATH } from "../../../../packages/shared/src/texContract/aboutNoteLimits.cjs";
import { currentAfterConflict, replaceNoteText } from "../tools/notes/replaceInObject.js";

/** Whether a save of `path` may fill starters: only the person's own about note. */
export function fillsStarters(path) {
  return path === ABOUT_ME_PATH;
}

/** The current text and version of `path` for a fill, or null. */
async function current(store, path) {
  if (collaborationSupported(store) && collaborationEligible(path, "")) {
    const doc = await currentAfterConflict(store, path);
    return doc ? { text: doc.text, etag: doc.etag, collab: true } : null;
  }
  const got = await store.get(path);
  return got ? { text: await got.text(), etag: got.etag, collab: false } : null;
}

/** Fill the untouched Tex starters from `aboutText`; answers the starter paths it filled. */
export async function fillTexStarters(store, aboutText) {
  const fill = starterFillFromAbout(aboutText);
  const filled = [];
  let found = 0;
  let untouched = 0;
  let failed = 0;
  for (const starter of STARTERS) {
    const items = fill[starter.id];
    if (!Array.isArray(items)) continue;
    try {
      const now = await current(store, starter.path);
      if (now === null) continue;
      found++;
      if (!isUntouchedTexStarter(starter.id, now.text)) continue;
      untouched++;
      if (items.length === 0) continue;
      const text = filledStarter(starter.id, now.text, items);
      if (now.collab) {
        await replaceNoteText(store, starter.path, { expectedEtag: now.etag, onlyCurrent: true, text });
      } else {
        const put = await store.put(starter.path, text, { onlyIf: { etagMatches: now.etag } });
        if (put === null) continue;
      }
      filled.push(starter.path);
    } catch {
      // A conflict means the person got there first; anything else leaves the starter as it was.
      failed++;
    }
  }
  // Counts only, never a word of the note: whether the starters were there, still untouched, and what the about note
  // held for them. One line per about-note save, which is rare: found 0 is a workspace without starters.
  {
    console.log(
      JSON.stringify({
        event: "starter_notes_fill",
        workspace: store.workspaceId ?? null,
        found,
        untouched,
        work_items: fill.work.length,
        people_items: fill.people.length,
        filled: filled.length,
        failed,
      }),
    );
  }
  return filled;
}
