/**
 * Who one new comment is for (projects/doc-collaboration, part 1, signed off 2026-12-03). Pure: the watch
 * (`commentTags.js`) hands it what the note, its follow rows and the bot cards say, and keeps what it answers
 * (`commentPings.js`).
 *
 * In this order, and each holder once, under the first (strongest) reason that reaches them, so someone who is the
 * note's owner, mentioned and subscribed at once gets one item:
 *
 *   1. `mention`: each `@name` the comment tags. A bot by its card's mail name; anyone else as a person. A person whose
 *      card names a `delegate:` is reached through that bot first (`via` the person), never past it.
 *      `@role:pos-3` asks a position (`commentRoles.js`): one item held by the position, whoever holds it.
 *   2. `owner`: the note's owner, for a new thread, and for any comment that tags nobody (agent mail v2 change 6,
 *      approved by Seyi 2026-12-05: "Untagged comments on a note reach its owner").
 *   2b. the mock's maker, as an owner of the mock, when the comment is pinned on a mock or an attached `.html` artifact,
 *      on the same terms as the note's owner (`mockMakers.js`; projects/mock-comments-in-mail, option A). A mock with
 *      no maker recorded has none here, and its note's owner is the one told.
 *   3. `following`: who commented earlier in this thread, and who already holds an item on it (commenting follows that
 *      thread, and only that thread).
 *   4. `subscribed`: who subscribed to the whole note.
 *
 * Never its own author, never Tex (it answers `@Tex` in the editor). A person reaches the list only where `sees` says
 * they may open the note: a mention of someone who may not is left out here, and refused at write time by the gateway.
 * A muted thread and an unsubscribed note keep everything but a mention away.
 */

import { isRole } from "./commentRoleKeys.js";
import { isPerson, whoKey } from "./commentPings.js";

const NO_POSITIONS = Object.freeze({ holds: new Set(), works: new Set() });

/**
 * @param {{
 *   author: string, first: boolean, tags: string[], earlier: string[], holders: string[], owner: string | string[] | null, maker?: string | null,
 *   follows: {subscribed: Set<string>, unsubscribed: Set<string>, muted: Set<string>}, thread: string,
 *   own?: {holds: Set<string>, works: Set<string>}, the positions the author holds and works, as item holders
 *   botOf: (tag: string) => string | null, sees: (handle: string) => boolean | null, delegateOf: (handle: string) => string | null,
 * }} input
 * @returns {{to: Map<string, {reason: string, via: string | null}>, refused: string[]}}
 */
export function recipientsFor({ author, first, tags, earlier, holders, owner, maker = null, follows, thread, own = NO_POSITIONS, botOf, sees, delegateOf }) {
  const self = authorKey(author, botOf);
  const to = new Map();
  const refused = [];
  const quiet = (who) => follows.unsubscribed.has(who) || follows.muted.has(`${who}|${thread}`);
  const add = (who, reason, via = null) => {
    if (who === null || who === self || to.has(who)) return;
    // The writer is not told of their own words through a position either; only a mention asks the person they assist.
    if (own.holds.has(who) || (reason !== "mention" && own.works.has(who))) return;
    if (reason !== "mention" && quiet(who)) return;
    if (isPerson(who) && sees(who) !== true) {
      if (reason === "mention") refused.push(who);
      return;
    }
    to.set(who, { reason, via });
  };
  for (const tag of tags) {
    if (tag === "tex") continue;
    if (isRole(tag)) {
      add(tag, "mention");
      continue;
    }
    const bot = botOf(tag);
    if (bot !== null) {
      add(bot, "mention");
      continue;
    }
    const person = whoKey(`@${tag}`);
    if (person === null || person === self) continue;
    const delegate = delegateOf(person);
    // Routed through the delegate only where the person may open the note; a delegate never widens who is told.
    if (delegate !== null && delegate !== self && !to.has(delegate)) {
      if (sees(person) !== true) {
        refused.push(person);
        continue;
      }
      to.set(delegate, { reason: "mention", via: person });
      continue;
    }
    add(person, "mention");
  }
  // A note may name several owners (a project's `owner:` list): each is told.
  if (first || tags.length === 0) for (const each of [owner ?? []].flat()) add(whoKey(each), "owner");
  // The mock's maker is kept as a holder is (`@ada`, `grok-bot`): a person, or a bot whose card still signs that name.
  if ((first || tags.length === 0) && typeof maker === "string") add(isPerson(maker) ? whoKey(maker) : botOf(maker), "owner");
  for (const who of [...earlier, ...holders]) add(whoKey(who), "following");
  for (const who of follows.subscribed) add(who, "subscribed");
  return { to, refused: [...new Set(refused)] };
}

/** A comment's author as items are kept: `@ada` for a person; a bot's mail name where a card signs it; else null. */
export function authorKey(author, botOf) {
  const wrote = String(author ?? "").trim();
  if (wrote.startsWith("@")) return whoKey(wrote);
  const mail = whoKey(wrote);
  return mail !== null && botOf(mail) === mail ? mail : null;
}
