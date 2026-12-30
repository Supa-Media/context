/**
 * WHO ELSE CHANGED A BOT'S CARD: one approval covers all of a person's bots in one environment
 * (docs/decisions/app-and-console/computer-logins.md), and stops at a card somebody else had a hand in. The workspace
 * object sees every save of a note, so it keeps, for each note, everybody who saved it.
 *
 * - A save counts as one person's only when it came through a connection only they can be behind: an AI client or a bot of
 *   theirs. The gateway says so (`store/workspaceRouting.js` `ownSave`), from the session and never from the request.
 * - Anything else is kept as nobody's: a save from the app, whose text can carry what somebody else typed in the same open
 *   note, a group chat's, a synced table's, the control plane's, and one with no name on it. Nobody's is somebody else's.
 * - Only a save made whole in the object counts (`collabReplace.js`, `createNote.js`). One written from the gateway in two
 *   steps, one that finished a save somebody else left half done, and a card moved, renamed or brought back, are nobody's.
 * - A person's Approve on that bot's page settles what was saved until then (`settle`).
 *
 * Every note and not only the cards, because a note may be made a card later. A row is written the first time somebody saves
 * a note, and once more after each settling; every other save is one read. Ids only, never a note's words.
 */

import { noteIdOfKey } from "./asks/seatSavers.js";

const ACCOUNT = /^[A-Za-z0-9_-]{1,128}$/;
const NOTE = /^[A-Za-z0-9-]{1,128}$/;
const NOBODY = "";
/**
 * How long after an Approve the wide approval stays off that bot. A start under way read the card a moment ago, maybe
 * before the words that were approved; the bot's own approval, of the exact words, is what lets it start meanwhile.
 */
export const SETTLE_MS = 60_000;

/**
 * A card that comes to another place, or comes back, may be an old one of the person's own, put there by somebody else:
 * asked about again. Whoever changes the row, by whatever path, comes by here. Once the rows' table is there.
 */
export function watchMovedCards(sql) {
  sql.exec(`CREATE TRIGGER IF NOT EXISTS ws_note_savers_moved AFTER UPDATE ON ws_rows
    WHEN NEW.note_id IS NOT NULL AND NEW.gone = 0 AND (OLD.path <> NEW.path OR OLD.gone <> 0) AND NEW.path LIKE '%/about.md'
    BEGIN
      INSERT INTO ws_note_savers (note_id, account, settled) VALUES (NEW.note_id, '', NULL) ON CONFLICT(note_id, account) DO UPDATE SET settled = NULL;
    END`);
}

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** `etagNow(key)`: the version the object holds of a note now, or null. */
export function noteSavers(sql, now = Date.now, etagNow = () => null) {
  sql.exec("CREATE TABLE IF NOT EXISTS ws_note_savers (note_id TEXT NOT NULL, account TEXT NOT NULL, settled INTEGER, PRIMARY KEY (note_id, account))");
  // Set when a save couldn't be written down. A write never fails for it, so from then on nothing is said to be one person's.
  let missed = false;
  return {
    /** Told of every write that landed (`texStore/objects.js` `onPut`). Never throws. */
    noted(key, change) {
      const noteId = noteIdOfKey(key);
      if (noteId === null || change?.changed !== true) return;
      try {
        const account = change.own === true && typeof change.saver === "string" && ACCOUNT.test(change.saver) ? change.saver : NOBODY;
        const row = all(sql.exec("SELECT settled FROM ws_note_savers WHERE note_id = ? AND account = ?", noteId, account))[0];
        if (row !== undefined && row.settled === null) return;
        sql.exec("INSERT INTO ws_note_savers (note_id, account, settled) VALUES (?, ?, NULL) ON CONFLICT(note_id, account) DO UPDATE SET settled = NULL", noteId, account);
      } catch {
        missed = true;
      }
    },
    current(noteId, etag) {
      return typeof etag === "string" && NOTE.test(noteId) && etagNow(`notes/${noteId}.md`) === etag;
    },
    /** Whether nobody but `owner` saved the note since they last settled it. False for a note that can't be told. */
    onlyBy(noteId, owner) {
      if (missed || typeof noteId !== "string" || !NOTE.test(noteId) || typeof owner !== "string" || !ACCOUNT.test(owner)) return false;
      // A note kept under an older name, or gone, has saves nobody wrote down here.
      if (etagNow(`notes/${noteId}.md`) === null) return false;
      return all(sql.exec("SELECT account, settled FROM ws_note_savers WHERE note_id = ?", noteId)).every(({ account, settled }) => account === owner || (settled !== null && now() - settled >= SETTLE_MS));
    },
    /**
     * `owner` approved the note at `etag`: what others saved until then is theirs to stand for. A note saved again since
     * they were shown it settles nothing, so no one's words slip in under the press.
     */
    settle(noteId, owner, etag) {
      if (typeof noteId === "string" && NOTE.test(noteId) && typeof etag === "string" && etagNow(`notes/${noteId}.md`) === etag) sql.exec("UPDATE ws_note_savers SET settled = ? WHERE note_id = ? AND account <> ?", now(), noteId, owner);
    },
  };
}
