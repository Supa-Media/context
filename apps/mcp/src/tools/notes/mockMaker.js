/**
 * The gateway's record of who made a live mock (projects/mock-comments-in-mail, option A, Steve Jobs 2026-12-06), so
 * a comment pinned on it reaches its maker after the note's owner (`workspaceStore/mockMakers.js`).
 *
 * After a save of its own, `toolWriteNote` tells the workspace object when the save added or removed an inline
 * `html-preview` mock, or created a `.html` note (an attached artifact). The maker is this save's signer, worked out
 * here from the session and never from an argument: the bot the connection is bound as for this note (the one a
 * comment from it is signed as, `comment.js` `commentSigner`), a bot's helper as its bot, else the session's own
 * person. A connection bound as several bots that does not say which, or one with no person, records nobody, and its
 * mock falls back to the note's owner.
 *
 * Never fails a save, and costs nothing when no mock was added or removed.
 */

import htmlMocks from "../../../../../packages/shared/src/htmlMocks.cjs";
import mail from "../../../../../packages/shared/src/mail.cjs";
import { boundBotsOf, botFor } from "../../mail/boundBot.js";
import { isEncryptedNote } from "../../encryption.js";

const { mailName } = mail;
/** The save's own mock rule, kept beside this so `write.js` takes its mock helpers from one place. */
export const { inlineMockRefusal } = htmlMocks;
const PERSON = /^@[a-z0-9][a-z0-9_.-]{0,63}$/i;

const closedFences = (text) => htmlMocks.htmlFences(text).filter((fence) => fence.closed);

/**
 * The new list of inline mocks, each `{from}`: the number the same HTML had before (each old one claimed once), or null
 * for one this save added. Null when the count did not change: an edited mock keeps its number and its maker.
 */
export function fenceChanges(before, after) {
  const old = before === null ? [] : closedFences(before);
  const now = closedFences(after);
  if (old.length === now.length) return null;
  const free = old.map((fence) => ({ index: fence.index, body: fence.body, taken: false }));
  return now.map((fence) => {
    const same = free.find((each) => !each.taken && each.body === fence.body);
    if (same === undefined) return { from: null };
    same.taken = true;
    return { from: same.index };
  });
}

/** Who signs this save, as comment items name a holder: a bot's mail name or a person's `@handle`; null for nobody. */
export async function saveSigner(store, path, asked = null) {
  const actor = store?.actor;
  if (actor?.helper) return typeof actor.helper.mail === "string" && actor.helper.mail !== "" ? actor.helper.mail : null;
  if (actor?.client === "Tex" || actor?.client === "Texts (iMessage)") return null;
  const bots = await boundBotsOf(store).catch(() => []);
  const speaking = botFor(bots, { path, named: typeof asked === "string" && mailName(asked) ? mailName(asked) : null });
  if (speaking.error) return null;
  if (typeof speaking.bot?.bot === "string" && speaking.bot.bot !== "") return speaking.bot.bot;
  const person = typeof actor?.name === "string" ? actor.name.trim() : "";
  return PERSON.test(person) ? person.toLowerCase() : null;
}

/** Tell the workspace object who made the mocks this save added. `before` is the stored text, null for a new note. */
export async function recordMockMaker(store, { path, before, after, created, as = null }) {
  if (typeof store?.objectComments?.maker !== "function" || typeof after !== "string" || isEncryptedNote(after)) return;
  if (before !== null && isEncryptedNote(before)) return;
  try {
    const isFile = created && /\.html$/i.test(path);
    const fences = isFile ? null : fenceChanges(before, after);
    if (!isFile && fences === null) return;
    const author = await saveSigner(store, path, as);
    // A removed mock still renumbers the rest, with nobody to credit for an added one.
    if (author === null && (isFile || fences.every((fence) => fence.from === null))) return;
    await store.objectComments.maker(path, { author: author ?? "", ...(isFile ? {} : { fences }) });
  } catch {
    // The mock falls back to its note's owner.
  }
}
