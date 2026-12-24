/**
 * The seams between Agent Mail's parts (SUPA-292). These are the only places one part's code calls another's:
 *
 *   changed({ note_id, chat, threads: [ids], at, what })  the writer says a save changed mail; the live update listens
 *   visibleNotes(sees, rowOf) → { sees(noteId) }           whether one reader may see a mail note, for reads and sockets
 *   askCounts(store, judge) → { you, directs, team }       the asks waiting, counted one way (`reads.js`)
 *
 * `what` is "message" (a line landed), "state" (a thread opened, closed or was renamed), "seen" (with `person`) or
 * "read" (the bot it was sent to read it);
 * "asks" alone, with nothing beside it, says only the counts of asks moved, and "pins" with a `person` that their pins did.
 */

export const CHANGES = Object.freeze(["message", "state", "seen", "read"]);

const text = (value, max = 256) => typeof value === "string" && value !== "" && value.length <= max;

/** The change as listeners take it, or null for one that is not a change. */
export function changeOf(event) {
  if (event === null || typeof event !== "object") return null;
  // An ask was settled with no line of its own (`askCloses.js`): only the counts moved, and no thread did.
  if (event.what === "asks") return { what: "asks" };
  // Someone pinned or unpinned a chat (`pins.js`): their own devices hear of it, and nobody else.
  if (event.what === "pins") return text(event.person) ? { what: "pins", person: event.person } : null;
  if (!text(event.note_id) || !text(event.chat) || !CHANGES.includes(event.what) || !Number.isFinite(event.at)) return null;
  const threads = Array.isArray(event.threads) ? [...new Set(event.threads.filter((id) => text(id)))] : [];
  if (threads.length === 0) return null;
  // A read mark names whose it is (the account's id), so its frame goes to that person's own devices and nobody else's.
  const person = event.what === "seen" && text(event.person) ? { person: event.person } : {};
  return { note_id: event.note_id, chat: event.chat, threads, at: event.at, what: event.what, ...person };
}

/** One object's hub. A listener that throws never stops a save or another listener. */
export function mailChanges() {
  const listeners = new Set();
  return {
    listen(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    changed(event) {
      const change = changeOf(event);
      if (change === null) return false;
      for (const listener of listeners) {
        try {
          listener(change);
        } catch {
          console.log(JSON.stringify({ event: "mail_change_listener_failed", what: change.what }));
        }
      }
      return true;
    },
  };
}

/**
 * Which mail notes one reader may see, judged on demand and remembered for the call. `sees` is the reader's judge
 * over a live tree row (`judge.sees(row)`), read live each time this is made, never a kept list; `rowOf` finds a
 * note's live row by its id (`store.rows.byNoteId`). A note with no live row, or one the judge holds back, is not
 * seen: a read walks its rows in order and drops those notes before it counts anything or makes a cursor.
 */
export function visibleNotes(sees, rowOf) {
  const known = new Map();
  return {
    sees(noteId) {
      if (typeof noteId !== "string" || noteId === "") return false;
      let answer = known.get(noteId);
      if (answer === undefined) {
        const row = rowOf(noteId);
        answer = row !== null && row !== undefined && sees(row) === true;
        known.set(noteId, answer);
      }
      return answer;
    },
  };
}
