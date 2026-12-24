/**
 * Which bot a check-in is for: the one rule both the gateway (`orient/botCheck.js`) and the workspace's own object
 * (`workspaceStore/serveBotCheckIn.js`) judge it by, so a check-in answered in one trip is refused exactly where one
 * answered in several is.
 */

import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { botCards, lookUpBot, speakersOf } from "../tools/notes/botCards.js";

const { mailJoinName } = areaBots;
const { answersTo, cardMailName, cardOwner } = botFolders;

/**
 * The mail name this connection is bound as when it is `rawBot`, by its bot name or its name (the one test both
 * check-in paths use), `{stale}` when it is bound under a name its own card no longer signs, or null. The mail name,
 * never the words: two owners' Muses are both called Muse, and Shyoh's checking in must not mark Seyi's (`muse` and
 * `muse-shyoh`; bots grouped by owner, 2026-11-28).
 *
 * `cardOf` finds the card a folder path or a doubtful name stands for, which lists the tree. The workspace object,
 * answering a check-in in one trip, passes one that gives up instead (`workspaceStore/serveBotCheckIn.js`).
 */
export async function boundAs(store, rawBot, boundOf, { cardOf = cardFor } = {}) {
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
