/**
 * `ws.bots.checkin`: a bot's check-in with its binding found here, in one trip (SUPA-322). The gateway used to ask this
 * object three things in a row: which bots the connection is bound as (`ws.mail.bound`), which lifecycle sheets it has
 * not read (`ws.lifecycle.stale`), and then the check-in (`ws.bots.check`), with the bot's own card read beside the
 * first. All of it is in this object, so one call answers it.
 *
 * It only ever says yes. The binding is read from its row on every call, never kept, and the bot is judged by the
 * gateway's own rule (`orient/judgeBotCard.js`) over the cards here. An unbound connection, a stale name, a mailbox
 * its managed runner holds, a card that does not settle it, or facts this object cannot answer are
 * all `{served: true}` with no bot: nothing is recorded, and the gateway judges it as it did before.
 *
 * Unread lifecycle sheets must be handed over before the queue is read, and their bytes may be outside this object, so
 * where there are any it answers their paths and records nothing; the gateway hands them over and then checks in.
 */

import { boundByReadCard } from "../orient/boundAs.js";
import { speakersOf } from "../tools/notes/botCards.js";
import { mailBots } from "./mailBots.js";
import { waitForMarks } from "./marks.js";
import { serveBotCheck, withArrival } from "./serveBotCheck.js";

/** The lifecycle sheets `sees` lets this reader open whose newest save this object has not read (`lifecycleAsks.js`). */
export function staleSheets(store, sees) {
  return [...new Set([...store.lifecycleAsks.stale(sees), ...(store.facts?.projectSheetStale?.(sees) ?? [])])];
}

/** The mail name `fields.grantId` checks in as, or null for anything but a plain yes. */
async function botOf(store, fields, factsOf) {
  const names = Array.isArray(fields.names) ? fields.names.filter((name) => typeof name === "string") : [];
  let whole = true;
  const reader = {
    actor: { name: names[0] ?? "", formerNames: names.slice(1), clientId: fields.clientId },
    treeFacts: async (request) => {
      const answer = await factsOf(request);
      // The gateway asks the control plane for what this object does not serve, and may find a card there that says no.
      if (answer?.served !== true) whole = false;
      return answer;
    },
  };
  const bots = (store.mailBots ??= mailBots(store.sql)).of(fields.grantId);
  if (fields.cardAnswerOff !== true) {
    // Judged over every card here, as the gateway's own ask is (`botCardFacts.js`).
    const answer = bots.length === 0 ? null : await factsOf({ ask: "botCard", asked: fields.asked, bound: bots, owners: speakersOf(reader), clientId: fields.clientId });
    return answer?.served === true && typeof answer.verdict?.bot === "string" ? answer.verdict.bot : null;
  }
  const bot = await boundByReadCard(reader, fields.asked, async () => bots, {
    cardOf: async () => {
      throw new Error("only the gateway lists the tree");
    },
  });
  return whole && typeof bot === "string" && bot !== "" ? bot : null;
}

/**
 * @param {any} store the workspace object's store
 * @param {{asked?: unknown, grantId?: unknown, clientId?: unknown, names?: unknown, after?: unknown, fullAfterMs?: unknown, work?: boolean, id?: unknown, once?: boolean, keepNotices?: boolean}} fields
 * @param {() => {sees: (row: {path: string}) => boolean}} judgeOf this reader's clearance, as the rules stand when asked
 * @param {(request: object) => object} factsOf a note facts ask, judged for this reader (`serve.js` `answerFacts`)
 * @param {{arrived?: number}} timing when the call began here. Only a recorded check-in is timed: a refusal says no more than it did
 */
export async function serveBotCheckIn(store, fields, judgeOf, factsOf, timing = {}) {
  // A change still on its way here may narrow what this reader sees, so it is waited for before anything is judged.
  if (await waitForMarks(store.marks ?? null)) return { served: false };
  const judge = judgeOf();
  const bot = await botOf(store, fields, factsOf);
  if (bot === null) return { served: true };
  const sees = (path) => judge.sees({ path });
  const stale = store.lifecycleAsks === undefined ? [] : staleSheets(store, sees);
  if (stale.length > 0) return { served: true, bot, stale };
  const { after, fullAfterMs, work, id, once, keepNotices } = fields;
  return withArrival({ served: true, bot, check: await serveBotCheck(store, { bot, after, fullAfterMs, work, id, once, keepNotices }, sees, { judge }) }, timing);
}
