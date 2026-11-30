/**
 * The gateway's side of read-only mail, a memo (`packages/shared/src/memoMail.cjs`; `docs/decisions/note-mail.md`, "A
 * memo"). Every gateway door that saves a note asks `memoGate` with the text it holds and the text it would write; the
 * area is read only when the save posts in a memo or turns one on or off, so an ordinary save pays nothing.
 *
 * The workspace object makes the same check itself on every save it runs (`workspaceStore/memoCheck.js`), with who is
 * writing taken from the session. This copy is for a save the object declines (`served: false`: a workspace not on its
 * object yet, a row that moved on the way), which the gateway then runs itself, and it gives the refusal before any
 * trip to the object.
 * TODO(memo): remove this gate once the `served: false` fallback is gone and every note save runs in its object.
 */

import memoMail from "../../../../packages/shared/src/memoMail.cjs";
import { getWithLegacyFallback } from "../storageLayout.js";
import { isEncryptedNote } from "../encryption/format.js";
import { boundBotsOf } from "./boundBot.js";

const { areaAboutPaths, memoAsked, memoRefusal, postersFromAbouts } = memoMail;

/** The text of each area `about.md` above `path`, nearest first; null where there is none or it can't be read. */
async function aboutsAbove(store, path) {
  return await Promise.all(
    areaAboutPaths(path).map(async (about) => {
      try {
        const stored = await getWithLegacyFallback(store, about);
        if (stored === null) return null;
        const text = await stored.text();
        return isEncryptedNote(text) ? null : text;
      } catch {
        return null;
      }
    }),
  );
}

/** Who may post in the memo at `path`: the nearest area's owner and delegate, or null when none names any. */
export async function memoPosters(store, path) {
  return postersFromAbouts(await aboutsAbove(store, path));
}

/**
 * Who a connection is, for a memo: the bots it speaks as when it is bound as any (`mail/boundBot.js`), else its person.
 * `speaking`, when given, is the one bot a mail line is signed by.
 */
export function memoWho(store, { bots = [], speaking = null } = {}) {
  // A bot's helper speaks as itself ("<name> via <bot>"), neither its bot nor that bot's person, so it never posts in a memo.
  if (store?.actor?.helper) return { person: null, bots: [] };
  if (speaking !== null && speaking !== undefined) return { person: null, bots: [speaking] };
  if (Array.isArray(bots) && bots.length > 0) return { person: null, bots };
  return { person: typeof store?.actor?.name === "string" ? store.actor.name : null, bots: [] };
}

/** Null when the save may go, else the refusal naming who can post. `who` may be a function, asked only when needed. */
export async function memoGate(store, { path, stored, next, who }) {
  if (!memoAsked(stored, next)) return null;
  const [posters, writer] = await Promise.all([memoPosters(store, path), typeof who === "function" ? who() : who]);
  return memoRefusal({ stored, next, posters, who: writer });
}

/** `toolWriteNote`'s gate: `who` is the mail tool's speaker when it passes one, else the connection's bots or person. */
export async function memoWriteRefusal(store, path, stored, next, who) {
  return await memoGate(store, { path, stored, next, who: async () => who ?? memoWho(store, { bots: await boundBotsOf(store) }) });
}
