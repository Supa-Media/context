/**
 * Which bot a check-in is for, judged over every card of the workspace (`workspaceStore/botCardFacts.js` reads them;
 * `orient/boundAs.js` asks). Pure. The same judge answers a check-in in one trip and one in several.
 *
 * A card matches by the mail name the connection is bound as (anyone's card), or, among the person's own cards, by the
 * card paths or the card's own name, for the name asked and for every name the binding holds: the caller picks the word
 * it asks with, so the answer never depends on it. Cards the reader may not see count, and are never described.
 *
 * Which card decides, in order: the person's own that signs a bound name; their other matching cards; one of their
 * cards that could not be read; another owner's that signs a bound name; anyone else's that could not be read; no card.
 */

import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";

const { mailJoinName } = areaBots;
const { botCardPaths } = areaRoutines;
const { answersTo, cardMailName, cardOwner, findBotCard, parseBotRef } = botFolders;

/** How a card's text came out: read, sealed or badly written (`unfit`), or not read this time (`unread`). */
export const CARD = Object.freeze({ READ: "read", UNFIT: "unfit", UNREAD: "unread" });
/** Why a check-in is not judged, as `{refused}` says it. */
export const REFUSED = Object.freeze({ UNREAD: "unread", UNSEEN: "unseen", UNFIT: "unfit" });

const FOLDER = /^bots\/(.+?)(?:\/about\.md)?\/?$/i;

/** Whether `asked` names a card's folder outright (`bots/seyi/poke`). */
export const asksByFolder = (asked) => /^bots\//i.test(asked);

/** The bindings `asked` stands for, the exact mail name first. A folder path may be any of them. */
export function bindingsFor(bound, asked) {
  if (asksByFolder(asked)) return [...bound];
  const bot = mailJoinName(asked);
  const exact = bound.filter((each) => mailJoinName(each.bot) === bot);
  return [...exact, ...bound.filter((each) => !exact.includes(each) && mailJoinName(each.name ?? "") === bot)];
}

/**
 * `{bot}` (checks in as that mail name), `{exclusive: true}` (its managed runner holds the mailbox), `{stale}` (bound
 * under a name its card no longer signs), `{refused}` (`REFUSED`), or `{none: true}` (not this connection's bot).
 *
 * @param {{cards: Array<{path: string, folder: string, slug: string, ownerFolder: string | null, props: Record<string, unknown>, named: boolean, state: string, seen: boolean}>, areas: string, asked: string, bound: Array<{bot: string, name?: string}>, owners: string[], clientId?: string | null}} ask
 *   `named`: the card's own front matter was read, so its mail name, owner and holder are known.
 */
export function judgeBotCard({ cards, areas, asked, bound, owners, clientId = null }) {
  const matching = bindingsFor(bound, asked);
  if (matching.length === 0) return { none: true };
  const boundMails = new Set(bound.map((each) => mailJoinName(each.bot)));
  const signs = (card) => (card.named ? cardMailName(card) : null);
  const open = (card) => card.seen && card.state === CARD.READ;
  /** The answer of cards that all sign `mail`: refused where any of them gives the mailbox to its managed runner. */
  const as = (mail, group) => (group.some((card) => signs(card) === mail && runnerHolds(card, mail, clientId)) ? { exclusive: true } : { bot: mail });
  if (asksByFolder(asked)) return judgeFolder({ cards, asked, bound, owners, boundMails, signs, open, as });

  const mails = new Set(matching.map((each) => mailJoinName(each.bot)));
  // Every word for this bot: the one asked, and the ones its binding holds.
  const names = [...new Set([asked, ...matching.flatMap((each) => [each.name ?? "", each.bot])].map((name) => String(name).trim()).filter((name) => name !== ""))];
  const paths = new Set(names.flatMap((name) => botCardPaths(areas, name, { owners })));
  const words = names.map(parseBotRef).filter((ref) => ref.owner === null || owners.includes(ref.owner)).map((ref) => ref.name);
  const matches = (card) => paths.has(card.path) || words.some((name) => answersTo(card, name));
  // A card whose owner nothing says (an old folder, its text unread) is the person's own at a name asked.
  const isOwn = (card) => {
    const owner = cardOwner(card);
    return owner === "" ? !card.named && paths.has(card.path) : owners.includes(owner);
  };
  const own = cards.filter(isOwn);
  const theirs = cards.filter((card) => !own.includes(card));

  const signers = own.filter((card) => mails.has(signs(card)) || (matches(card) && boundMails.has(signs(card))));
  if (signers.length > 0) {
    const readable = signers.filter(open);
    if (readable.length > 0) return as(chosenMail(readable, asked, botCardPaths(areas, asked, { owners }), signs), readable);
    return { refused: signers.some((card) => !card.seen) ? REFUSED.UNSEEN : REFUSED.UNFIT };
  }
  const ownUnread = own.some((card) => card.state === CARD.UNREAD);
  const named = own.filter(matches);
  if (named.some((card) => !card.seen)) return { refused: REFUSED.UNSEEN };
  if (named.some((card) => card.state === CARD.UNREAD)) return { refused: REFUSED.UNREAD };
  if (named.some((card) => card.state === CARD.UNFIT)) return { refused: REFUSED.UNFIT };
  // Before a sibling's name is given as the right one: an unread card of theirs may be the one that signs it.
  if (ownUnread) return { refused: REFUSED.UNREAD };
  if (named.length > 0) {
    const card = named.find((each) => paths.has(each.path)) ?? named[0];
    return { stale: { bound: matching.map((each) => mailJoinName(each.bot)), card: card.path, mail: signs(card) } };
  }
  for (const each of matching) {
    const mail = mailJoinName(each.bot);
    const signing = theirs.filter((card) => signs(card) === mail);
    if (signing.length === 0) continue;
    const readable = signing.filter(open);
    if (readable.length > 0) return as(mail, readable);
    return { refused: signing.some((card) => !card.seen) ? REFUSED.UNSEEN : REFUSED.UNFIT };
  }
  if (theirs.some((card) => card.state === CARD.UNREAD)) return { refused: REFUSED.UNREAD };
  return { bot: mailJoinName(matching[0].bot) };
}

/** Whether `card` gives its mailbox to its managed runner and this client is not that runner. */
function runnerHolds(card, mail, clientId) {
  return Boolean(card.props?.direct_mail_since) && card.props.runs_on === "cloudflare" && clientId !== `context_bot_runner_${mail}`;
}

/** Of the readable cards that sign a bound name, the mail name `asked` means: its own card paths', the exact one, then the name's. */
function chosenMail(readable, asked, paths, signs) {
  const placed = new Set(readable.filter((card) => paths.includes(card.path) && answersTo(card, asked)).map(signs));
  if (placed.size === 1) return [...placed][0];
  const exact = readable.find((card) => signs(card) === mailJoinName(asked));
  if (exact !== undefined) return signs(exact);
  const answering = readable.filter((card) => answersTo(card, asked));
  return signs(answering.find((card) => card.ownerFolder !== null) ?? answering[0] ?? readable[0]);
}

/** A check-in by a card's folder: the one card it names, which must sign a name this connection is bound as. */
function judgeFolder({ cards, asked, bound, owners, boundMails, signs, open, as }) {
  const folder = FOLDER.exec(asked)?.[1] ?? "";
  const slug = folder.split("/").pop() ?? "";
  const owner = folder.includes("/") ? folder.split("/")[0] : "";
  const readable = cards.filter(open);
  const at = cards.filter((card) => card.folder.toLowerCase() === `bots/${folder}`.toLowerCase());
  const found = at.find(open) ?? findBotCard(readable, slug, { speaker: owners, owner })?.card ?? null;
  if (found !== null && boundMails.has(signs(found))) {
    return as(signs(found), readable.filter((card) => cardOwner(card) === cardOwner(found)));
  }
  // Nothing readable says yes. Only a connection bound under a name this folder gives, or its card signs, is told why.
  const given = new Set([slug, ...(owner === "" ? [] : [`${slug}-${owner}`])].map(mailJoinName));
  const claimed = bound.some((each) => given.has(mailJoinName(each.bot)) || given.has(mailJoinName(each.name ?? ""))) || at.some((card) => boundMails.has(signs(card)));
  if (!claimed) return { none: true };
  if (at.some((card) => !card.seen)) return { refused: REFUSED.UNSEEN };
  if (at.some((card) => card.state === CARD.UNREAD)) return { refused: REFUSED.UNREAD };
  if (at.some((card) => card.state === CARD.UNFIT)) return { refused: REFUSED.UNFIT };
  if (at.length === 0 && cards.some((card) => card.state === CARD.UNREAD)) return { refused: REFUSED.UNREAD };
  return { none: true };
}
