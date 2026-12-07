/**
 * The gateway's record of who made a live mock (projects/mock-comments-in-mail, option A, Steve Jobs 2026-12-06), so
 * a comment pinned on it reaches its maker after the note's owner (`workspaceStore/mockMakers.js`).
 *
 * After a save of its own, `toolWriteNote` tells the workspace object when the save gave an inline `html-preview`
 * mock HTML it did not have (a new mock, or a new version of one), or created a `.html` note (an attached artifact). The maker is this save's signer, worked out
 * here from the session and never from an argument: the bot the connection is bound as for this note (the one a
 * comment from it is signed as, `comment.js` `commentSigner`), a bot's helper as its bot, else the session's own
 * person. A connection bound as several bots that does not say which, or one with no person, records nobody, and its
 * mock falls back to the note's owner.
 *
 * Never fails a save, and costs nothing when no mock's HTML changed.
 */

import htmlMocks from "../../../../../packages/shared/src/htmlMocks.cjs";
import mockPins from "../../../../../packages/shared/src/mockPins.cjs";
import mail from "../../../../../packages/shared/src/mail.cjs";
import { boundBotsOf, botFor } from "../../mail/boundBot.js";
import { isEncryptedNote } from "../../encryption.js";

const { mailName } = mail;
/** The save's own mock rule, kept beside this so `write.js` takes its mock helpers from one place. */
export const { inlineMockRefusal } = htmlMocks;
const PERSON = /^@[a-z0-9][a-z0-9_.-]{0,63}$/i;

const closedFences = (text) => htmlMocks.htmlFences(text).filter((fence) => fence.closed);

/** How much of two versions of a mock is the same, 0 to 1: their common start and end over the longer one. */
export function likeness(a, b) {
  const long = Math.max(a.length, b.length);
  if (long === 0) return 1;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  return (start + end) / long;
}
/** At least this alike, a changed mock is the same mock edited and keeps its maker; less, it was replaced. */
export const EDIT_LIKENESS = 0.5;

/**
 * The inline mocks this save gave HTML the note did not have, each `{hash, from}`: `hash` is `mockHash` of its HTML, the
 * hash a pin on it records, and `from` the hash of the earlier version it edits, or null for a mock this save made.
 * Each new version is paired, in order, with the first gone version at least `EDIT_LIKENESS` alike (Workhorse's review
 * of #438: a one-character edit saved beside a new mock keeps the edited mock's maker; a mock replaced by another is
 * the new one's signer's). Null when no mock's HTML is new.
 */
export function fenceChanges(before, after) {
  const old = before === null ? [] : closedFences(before);
  const now = closedFences(after);
  const hashed = (fences) => fences.map((fence) => ({ body: fence.body, hash: mockPins.mockHash(fence.body) }));
  const was = hashed(old);
  const is = hashed(now);
  const kept = new Set(was.map((each) => each.hash));
  const stays = new Set(is.map((each) => each.hash));
  const gone = was.filter((each) => !stays.has(each.hash)).map((each) => ({ ...each, taken: false }));
  const added = [];
  for (const fence of is) {
    if (kept.has(fence.hash) || added.some((each) => each.hash === fence.hash)) continue;
    const edited = gone.find((each) => !each.taken && likeness(each.body, fence.body) >= EDIT_LIKENESS);
    if (edited !== undefined) edited.taken = true;
    added.push({ hash: fence.hash, from: edited === undefined ? null : edited.hash });
  }
  return added.length === 0 ? null : added;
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
    // With no signer, an edited mock still keeps its maker; nothing else is kept.
    if (author === null && (isFile || fences.every((fence) => fence.from === null))) return;
    await store.objectComments.maker(path, { author: author ?? "", ...(isFile ? {} : { fences }) });
  } catch {
    // The mock falls back to its note's owner.
  }
}
