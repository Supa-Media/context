/**
 * Which bot a check-in is for: the one rule both the gateway (`orient/botCheck.js`) and the workspace's own object
 * (`workspaceStore/serveBotCheckIn.js`) judge it by, so a check-in answered in one trip is refused exactly where one
 * answered in several is.
 */

import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { botCards, lookUpBot, speakersOf } from "../tools/notes/botCards.js";
import { REFUSED, bindingsFor } from "./judgeBotCard.js";

const { mailJoinName } = areaBots;
const { answersTo, cardMailName, cardOwner } = botFolders;

/** What a check-in is told when its bot's card does not settle it. None names a path, and only the first says to try again. */
const REFUSAL_LINES = Object.freeze({
  [REFUSED.UNREAD]: "Couldn't read this bot's card, so it isn't checked in. Try again in a minute.",
  [REFUSED.UNSEEN]: "This connection can't see this bot's card, so it isn't checked in. Ask the bot's owner for access.",
  [REFUSED.UNFIT]: "This bot's card is encrypted or has a mistake in it, so it isn't checked in. Ask the bot's owner to fix the card.",
});

/** Each refusal as the log counts it. */
const LOGGED = Object.freeze({ [REFUSED.UNREAD]: "left_out", [REFUSED.UNSEEN]: "not_visible", [REFUSED.UNFIT]: "encrypted_or_mistaken" });

/**
 * Which bot this connection is when it is `rawBot`: its mail name, `{exclusive: true}` where the bot's managed runner
 * holds the mailbox, `{stale}` where it is bound under a name its card no longer signs, `{refused: line}` where the
 * card could not settle it, or null when it is not that bot. Only an answer over every card (`judgeBotCard.js`, asked
 * of the workspace object) says yes; a read that fails is tried once more.
 *
 * Flag `mcp.orient-card-answer`, on for everyone; off, `boundByReadCard` answers.
 */
export async function boundAs(store, rawBot, boundOf) {
  if (store.orientCardAnswerOff === true) return await boundByReadCard(store, rawBot, boundOf);
  const asked = String(rawBot ?? "").trim();
  if (asked === "") return null;
  let bound;
  try {
    bound = await boundOf(store);
  } catch {
    return null;
  }
  // A connection that is no such bot is told nothing about its card, so none is read.
  if (!Array.isArray(bound) || bindingsFor(bound, asked).length === 0) return null;
  const ask = { ask: "botCard", asked, bound: bound.map(({ bot, name }) => ({ bot, name })), owners: speakersOf(store), clientId: store.actor?.clientId ?? null };
  let reason = "unserved";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let verdict = null;
    try {
      const answer = await store.treeFacts?.(ask);
      verdict = answer?.served === true ? (answer.verdict ?? null) : null;
      reason = "unserved";
    } catch {
      reason = "failed";
    }
    if (typeof verdict?.bot === "string" && bound.some((each) => mailJoinName(each.bot) === verdict.bot)) return verdict.bot;
    if (verdict?.exclusive === true) return { exclusive: true };
    if (verdict?.stale) return { stale: verdict.stale };
    if (verdict?.none === true) return null;
    if (verdict?.refused === REFUSED.UNSEEN || verdict?.refused === REFUSED.UNFIT) return refused(store, verdict.refused, LOGGED[verdict.refused]);
    if (verdict?.refused === REFUSED.UNREAD) reason = LOGGED[REFUSED.UNREAD];
  }
  return refused(store, REFUSED.UNREAD, reason);
}

/** Counted with its reason, and no name or path. */
function refused(store, why, reason) {
  console.log(JSON.stringify({ event: "bot_check_in_refused", reason, workspaceId: store.actor?.workspaceId ?? null }));
  return { refused: REFUSAL_LINES[why] };
}

/**
 * With `mcp.orient-card-answer` off. The mail name this connection is bound as when it is `rawBot`, by its bot name or
 * its name (the one test both check-in paths use), `{stale}` when it is bound under a name its own card no longer signs, or null. The mail name,
 * never the words: two owners' Muses are both called Muse, and Shyoh's checking in must not mark Seyi's (`muse` and
 * `muse-shyoh`; bots grouped by owner, 2026-11-28).
 *
 * `cardOf` finds the card a folder path or a doubtful name stands for, which lists the tree. The workspace object,
 * answering a check-in in one trip, passes one that gives up instead (`workspaceStore/serveBotCheckIn.js`).
 */
export async function boundByReadCard(store, rawBot, boundOf, { cardOf = cardFor } = {}) {
  const asked = String(rawBot ?? "").trim();
  const bot = mailJoinName(asked);
  if (bot === "") return null;
  try {
    // Read only the caller's own visible card while its binding is fetched. Defer failures until needed.
    const ownPending = store.orientParallelBinding === true && !/^bots\//i.test(asked)
      ? ownCardMail(store, asked).then(value => ({ value }), error => ({ error })) : null;
    const bound = await boundOf(store);
    const reader = (mail,props) => props?.direct_mail_since && props.runs_on==="cloudflare" &&
      store.actor?.clientId!=="context_bot_runner_"+mail ? {exclusive:true}:mail;
    const isBound = (mail) => bound.some((each) => mailJoinName(each.bot) === mail);
    // A card's folder (`bots/seyi/poke`) names one bot outright, as the report from Seyi's Poke asked (2026-11-29).
    if (/^bots\//i.test(asked)) {
      const card = await cardOf(store, asked);
      const mail = card === null ? null : cardMailName(card);
      return mail !== null && isBound(mail) ? reader(mail,card.props) : null;
    }
    const matching = bound.filter((each) => mailJoinName(each.bot) === bot || mailJoinName(each.name ?? "") === bot);
    if (matching.length === 0) return null;
    // The speaker's own card of the name says which mail name is this bot's, and it settles it: a login bound as
    // `poke` before its card signed `poke-seyi` is not Sayo's Poke, whose mail `poke` now is (Poke, 2026-11-29:
    // Seyi's Poke kept listing Growth threads). Only the speaker's own card paths are read, never the whole tree, so a
    // check-in stays cheap.
    const ownResult = ownPending === null ? { value: await ownCardMail(store, asked) } : await ownPending;
    if ("error" in ownResult) throw ownResult.error;
    const own = ownResult.value;
    if (own !== null) {
      if (isBound(own.mail)) return reader(own.mail,own.props);
      return { stale: { bound: matching.map((each) => mailJoinName(each.bot)), card: own.card, mail: own.mail } };
    }
    // Two of this login's bots answer to the name and no own card was found by its paths: every card is read.
    if (matching.length > 1) {
      const card = await cardOf(store, asked);
      const mail = card === null ? null : cardMailName(card);
      if (mail !== null && isBound(mail)) return mail;
    }
    const found = bound.find((each) => mailJoinName(each.bot) === bot) ?? bound.find((each) => mailJoinName(each.name ?? "") === bot);
    return found === undefined ? null : mailJoinName(found.bot);
  } catch {
    return null;
  }
}

/**
 * `{mail, card}`: the mail name and path of the card of `asked` that is this connection's person's own, read at the
 * paths it would be at (`bots/<owner>/<bot>/about.md` and the older homes), or null when there is none or they differ.
 */
async function ownCardMail(store, asked) {
  const owners = speakersOf(store);
  if (owners.length === 0) return null;
  const cards = await botCards(store, { name: asked, owners, listed: false });
  const mine = cards.filter((card) => owners.includes(cardOwner(card)) && answersTo(card, asked));
  if (mine.length === 0) return null;
  const mails = new Set(mine.map(cardMailName));
  if (mails.size !== 1) return null;
  return { mail: [...mails][0], card: mine[0].path, props:mine[0].props };
}

/** The card `asked` names here (`Poke`, `bots/seyi/poke`, `poke-seyi`), with every card beside it, or null. */
async function cardFor(store, asked) {
  const folder = /^bots\/(.+?)(?:\/about\.md)?\/?$/i.exec(asked);
  const found = folder !== null ? await lookUpBot(store, folder[1].split("/").pop() ?? "", { owner: folder[1].includes("/") ? folder[1].split("/")[0] : "" }) : await lookUpBot(store, asked);
  if (!found?.card) return null;
  return { ...found.card, cards: found.cards };
}
