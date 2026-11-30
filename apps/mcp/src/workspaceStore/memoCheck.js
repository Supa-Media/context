/**
 * A memo, checked inside the workspace object (`packages/shared/src/memoMail.cjs`; `docs/decisions/note-mail.md`,
 * "A memo"): a save that posts mail in a read-only mail note, or turns one on or off, is refused here unless the writer
 * is its area's owner or delegate, so no door onto the note (a tool, the app, the live editor) can skip it.
 *
 * Who is writing comes with the call as `writer: {userId, grantId, handle, helper?}`, which the gateway takes from the
 * request's authenticated session (`store/workspaceRouting.js`), never from what the request asked to write. The
 * grant's bound bots are this object's own (`mailBots.js`); the area's `about.md` notes are read from its own rows.
 * A memo save with no writer, or one whose writer names nobody, is refused: it fails closed.
 *
 * An ordinary save, one that neither adds mail to a memo nor changes the flag, reads nothing.
 */

import memoMail from "../../../../packages/shared/src/memoMail.cjs";
import { isEncryptedNote } from "../encryption/format.js";
import { mailBots } from "./mailBots.js";
import { liveRowByPath } from "./rowsByPath.js";

const { areaAboutPaths, memoAsked, memoRefusal, postersFromAbouts } = memoMail;

export const MAIL_READ_ONLY = "MAIL_READ_ONLY";

const decoder = new TextDecoder();
const HANDLE = /^@[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** The text this object holds for the live note at `path`, or null where it has none or cannot read it. */
function textAt(store, path) {
  try {
    const row = liveRowByPath(store.sql, path);
    if (row === null || typeof row.storageKey !== "string") return null;
    const stored = store.objects.get(row.storageKey);
    if (stored === null || stored === undefined || !stored.body) return null;
    const text = decoder.decode(stored.body);
    return isEncryptedNote(text) ? null : text;
  } catch {
    return null;
  }
}

/** The text held at `key`, or null: the note as it stands before the save. */
export function storedTextAt(objects, key) {
  try {
    const stored = objects.get(key);
    return stored === null || stored === undefined || !stored.body ? null : decoder.decode(stored.body);
  } catch {
    return null;
  }
}

/**
 * Who `writer` is for a memo: the bots its grant is bound as here, else its person's handle. A bot's helper is
 * neither (it speaks as itself, "<name> via <bot>"), and no writer at all is nobody.
 */
export function memoWriter(store, writer) {
  if (writer === null || typeof writer !== "object" || writer.helper === true) return { person: null, bots: [] };
  const grantId = typeof writer.grantId === "string" && writer.grantId !== "" ? writer.grantId : null;
  let bots = [];
  if (grantId !== null && store.sql) {
    try {
      bots = (store.mailBots ??= mailBots(store.sql)).of(grantId);
    } catch {
      bots = [];
    }
  }
  if (bots.length > 0) return { person: null, bots };
  return { person: typeof writer.handle === "string" && HANDLE.test(writer.handle) ? writer.handle : null, bots: [] };
}

/**
 * Null when the save from `stored` to `next` at `path` may go, else `{code: MAIL_READ_ONLY, message}` naming who can
 * post. `stored` is null for a new note.
 */
export function memoRefusedHere(store, { path, stored, next, writer }) {
  if (typeof next !== "string" || (stored !== null && isEncryptedNote(stored)) || isEncryptedNote(next)) return null;
  if (!memoAsked(stored, next)) return null;
  const posters = postersFromAbouts(areaAboutPaths(path).map((about) => textAt(store, about)));
  const message = memoRefusal({ stored, next, posters, who: memoWriter(store, writer) });
  return message === null ? null : { code: MAIL_READ_ONLY, message };
}

/** The object's refusal of a new note, thrown by the gateway's create (`store/workspaceRouting.js`) so nothing puts it the long way. */
export class MailReadOnly extends Error {
  constructor(message) {
    super(typeof message === "string" && message !== "" ? message : "refused: this mail is read-only (a memo)");
    this.name = "MailReadOnly";
    this.code = MAIL_READ_ONLY;
  }
}
