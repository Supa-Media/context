/**
 * What a comment thread leaves waiting, and on whom, in the workspace object (SUPA-493; the reading itself is
 * `packages/shared/src/commentAsks.cjs`): a tag asks, a reply by whoever was asked answers, and that answer waits with
 * whoever asked until they resolve the thread, thank them or ask again. Only where the four messages are on
 * (`mailRows/switch.js`).
 *
 * A bot's side is its comment item (`commentPings.js`). A person's is one more row in "Needs you" too: an obligation of
 * source `comment` they owe by handle, kept under the thread's own key (`commentRoleKeys.js`), opened when they are asked
 * and when an answer waits for them, and cleared when neither is so. A position's is `commentRoles.js`.
 */

import { nextTurn } from "../../../../packages/sdk/interactions.js";
import commentAsksModule from "../../../../packages/shared/src/commentAsks.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { authorKey } from "./commentRecipients.js";
import { isRole, roleAskKey } from "./commentRoleKeys.js";
import { isPerson, whoKey } from "./commentPings.js";
import { obligations } from "./obligations.js";

const { commentAsks } = commentAsksModule;
const { cardMailName } = botFolders;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The bot a tag names, as the mail name its card signs, or null for a person, Tex or nobody. */
export function botOfTag(bots, tag) {
  if (tag === "tex") return null;
  const card = bots?.cardOfMail?.(tag) ?? null;
  const mail = card === null ? null : cardMailName(card);
  return typeof mail === "string" && mail !== "" && mail !== "tex" ? mail : null;
}

/**
 * `(thread, upTo?)` → `commentAsks`, everyone named as items are held (`@ada`, `grok-bot`, `role:pos-3`). The positions
 * are read once each: use it within one pass and let it go.
 */
export function askReader({ botOf, roles = null }) {
  const kept = new Map();
  const once = (key, read) => (kept.has(key) ? kept : kept.set(key, read())).get(key);
  const who = {
    nameOf: (tag) => (isRole(tag) ? once(tag, () => roles?.whoOf(tag) ?? null) : tag === "tex" ? null : (botOf(tag) ?? whoKey(`@${tag}`))),
    keyOf: (author) => authorKey(author, botOf),
    alsoAs: (self) => once(`as ${self}`, () => roles?.ownOf(self).works ?? []),
  };
  return (thread, upTo = undefined) => commentAsks(upTo === undefined ? thread : { events: thread.events.slice(0, upTo + 1) }, who);
}

/** Whether one of `names` still owes an answer in this thread. */
export const owes = (state, names) => state.asks.some((ask) => ask.answered === null && names.includes(ask.to));
/** Whether an answer waits for one of `names` to accept it. */
export const awaits = (state, names) => state.asks.some((ask) => ask.answered !== null && names.includes(ask.by));

/**
 * "Needs you" kept in step with one thread. `opens` says whether a person may open the note, and `delegateOf` the bot that
 * answers for them: what it holds first is not on their list. An answer to their own ask always is, since only they accept.
 */
export function syncPeople(sql, { noteId, thread, state, opens, delegateOf, now }) {
  const owed = obligations(sql);
  const key = roleAskKey(thread);
  const wanted = new Map();
  const want = (who, at) => {
    if (isPerson(who) && opens(who) === true) wanted.set(who, Math.max(Math.min(Date.parse(at) || now, now), wanted.get(who) ?? 0));
  };
  for (const ask of state.asks) {
    const { who, next } = nextTurn(ask.answered === null ? "ask" : "answer", { from: ask.by, to: ask.to });
    if (next === "accept" || (isPerson(who) && delegateOf(who) === null)) want(who, ask.answered ?? ask.at);
  }
  const open = all(sql.exec("SELECT id, owed_by, opened_at FROM ws_obligations WHERE source = 'comment' AND note_id = ? AND thread = ? AND position IS NULL AND receipt IS NULL", noteId, key));
  for (const row of open) if (!wanted.has(row.owed_by)) owed.settle(row.id, { by: "note", kind: "resolve", at: Math.max(now, row.opened_at) });
  for (const [who, at] of wanted) owed.open({ source: "comment", noteId, thread: key, owedBy: who, at });
}
