/**
 * Whose a bot is, and who answers for that person when its asks go unseen (`projects/agent-mail-v2`, changes 5 and 10,
 * approved by Seyi 2026-12-05). Seyi's and Sayo's bots share one workspace, so membership is not the boundary: every
 * escalation, dead letter and stall alert stays inside one principal, the person who owns the bot that missed.
 *
 *   - A bot's principal is its card's owner (`belongs_to:`, else its owner folder; `botFolders.cjs` `cardOwner`). A
 *     person's handle is its own principal. A name with neither has none, and nothing is routed for it.
 *   - The principal's delegate is their person card's `delegate:` (`<areas>/people/<handle>.md`).
 *     Tex there, or Tex in a position under theirs, is no bot to route to (`texAssists`).
 *   - Their dead-letter owner is the same card's `dead_letter:`, else their delegate.
 *
 * Either is answered only when it names a bot whose own card belongs to that same person: a card anyone may edit must
 * never send one person's missed asks to another person's bot. Nothing here is hard-coded to a name.
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import { propsOf } from "./commentReach.js";

const { cardMailName, cardOwner } = botFolders;
const { mailJoinName } = areaBots;

const word = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
const bareHandle = (handle) => {
  const bare = String(handle ?? "").trim().replace(/^@+/, "").toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{0,63}$/.test(bare) ? bare : null;
};
const rootOf = (areasRoot) => (typeof areasRoot === "function" ? areasRoot() : areasRoot);

/** The card a mail name or holder words reach, or null. */
function cardFor(bots, name) {
  if (typeof name !== "string" || name.trim() === "") return null;
  return bots?.cardOfMail?.(mailJoinName(name)) ?? bots?.cardOf?.(name) ?? null;
}

/** A person card's front matter (`<areas>/people/<handle>.md`), or null when it is no person's. */
function personProps(facts, areasRoot, handle) {
  const root = rootOf(areasRoot);
  const bare = bareHandle(handle);
  if (typeof root !== "string" || root === "" || bare === null) return null;
  const props = propsOf(facts, `${root}/people/${bare}.md`);
  return props !== null && props.kind === "person" ? props : null;
}

/**
 * The person `name` answers to, as `@handle`: a bot's card owner, or the person themself. Null for a name with no card
 * and no person card, or a card with no owner.
 *
 * @param {{cardOf?: Function, cardOfMail?: Function}} bots
 * @param {string} name a mail name, holder words, or `@handle`
 * @param {{facts?: any, areasRoot?: any}} [where] where person cards are read, to know a bare handle is a person
 */
export function principalOf(bots, name, { facts = null, areasRoot = null } = {}) {
  if (typeof name !== "string" || name.trim() === "") return null;
  if (name.trim().startsWith("@")) return bareHandle(name) === null ? null : `@${bareHandle(name)}`;
  const card = cardFor(bots, name);
  if (card !== null) {
    const owner = cardOwner(card);
    return owner === "" ? null : owner;
  }
  if (facts !== null && personProps(facts, areasRoot, name) !== null) return `@${bareHandle(name)}`;
  return null;
}

/** The mail name of the bot `said` names, when its card belongs to `principal`; null otherwise (never across people). */
function ownedBot(bots, said, principal) {
  const named = word(said);
  if (named === null || named.startsWith("@") || named.toLowerCase() === "tex") return null;
  const card = cardFor(bots, named);
  if (card === null || cardOwner(card) !== principal) return null;
  const mail = cardMailName(card);
  return typeof mail === "string" && mail !== "" && mail !== "tex" ? mail : null;
}

/**
 * Whether the person's assistant is Tex: their card says `delegate: Tex`, or Tex holds a position that reports straight
 * to one of theirs (`texAssistant.js`), which wins over a bot the card still names. Tex is never a bot to route to: it
 * is the person's own app, so what is theirs stays on them and their Tex goes through it as them.
 *
 * @param {{bots: any, facts: any, areasRoot: any}} where `bots.texSits(handle)`: whether the chart seats Tex so
 * @param {string} principal `@handle`
 */
export function texAssists({ bots, facts, areasRoot }, principal) {
  if (bareHandle(principal) === null) return false;
  if (String(personProps(facts, areasRoot, principal)?.delegate ?? "").trim().toLowerCase() === "tex") return true;
  return bots?.texSits?.(`@${bareHandle(principal)}`) === true;
}

/**
 * The principal's delegate bot, as its mail name: their person card's `delegate:`, when that bot is theirs. Null
 * otherwise.
 *
 * @param {{bots: any, facts: any, areasRoot: any}} where
 * @param {string} principal `@handle`
 */
export function delegateOfPrincipal({ bots, facts, areasRoot }, principal) {
  const props = personProps(facts, areasRoot, principal);
  if (props === null || texAssists({ bots, facts, areasRoot }, principal)) return null;
  return ownedBot(bots, props.delegate, `@${bareHandle(principal)}`);
}

/**
 * Who owns the principal's dead-letter list, as a mail name: their person card's `dead_letter:` (Hermes for Seyi's
 * bots), else their delegate (Billy for Sayo's), when that bot is theirs. Null when nobody is named: the dead letter
 * is still kept, and listed for whoever may read it, with no owner.
 *
 * @param {{bots: any, facts: any, areasRoot: any}} where
 * @param {string} principal `@handle`
 */
export function deadLetterOwnerOf({ bots, facts, areasRoot }, principal) {
  const props = personProps(facts, areasRoot, principal);
  if (props === null) return null;
  const handle = `@${bareHandle(principal)}`;
  return ownedBot(bots, props.dead_letter ?? props.dead_letters, handle) ?? delegateOfPrincipal({ bots, facts, areasRoot }, principal);
}
