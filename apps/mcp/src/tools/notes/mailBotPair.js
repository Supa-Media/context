/**
 * Bot-to-bot mail in `write mail` (`mail/botPairs.js`; Dev2, 2026-12-16): a bound bot's line to another bot lands in
 * their one conversation, `inbox/mail/direct/bot-<a>--bot-<b>.md`, whatever path it names.
 *
 * - `path: "inbox/mail/direct"` (or `"mail/direct"`, as position mail is addressed) with `to: "<bot's mail name>"` (not `role:`): the pair note with that bot.
 * - `path: "inbox/mail/direct/bot-a--bot-b.md"`: that note, when the sender is one of the two.
 * - A path in either bot's own mail folder for the other (`bots/<owner>/<b>/mail/<a>.md`, the old way to write, or
 *   `bots/<owner>/<a>/mail/<b>.md`, the old way to answer): the pair note, and the answer says where it went.
 *
 * Only a bound bot's own line moves (a helper's stays in its bot's helpers note, a person writes where they choose),
 * and only to another bot with a card here. Mail that is a role's work goes to the position (`to: "role:<position>"`,
 * SUPA-234); this is for what is between two bots and nobody's role. The pair note is made on its first line, at the
 * visibility its folder gives it, like a position conversation (`mailPosition.js`).
 */
import mail from "../../../../../packages/shared/src/mail.cjs";
import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import { boundBotsOf } from "../../mail/boundBot.js";
import { botFolderMail, botPairNames, botPairPath } from "../../mail/botPairs.js";
import { botCards } from "./botCards.js";
import { servedListingStore } from "../../tree/served.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";
import { effectiveVisibility } from "../../privacy/engine.js";
import { toolError, toolText } from "../results.js";
import { activityHintOf, withActivityHint } from "../../live/activityHint.js";
import mailLib from "../../../../../packages/shared/src/mail.cjs";

const { mailName } = mail;
const { cardByMailName, cardMailName } = botFolders;
/** `mail/direct` (as position mail is addressed) or the bot pairs' own folder, `inbox/mail/direct`. */
const DIRECT = /^(?:mail\/direct|inbox\/mail\/direct)\/?$/;

/**
 * `store`, able to list the tree for the bot cards. A tool call's store has no `treeEntries` of its own (orient's does),
 * so without this `botCards` found no cards and every bot's name was refused as "no bot with a card here" on production
 * (SUPA-234 QA, 2026-12-22), the way `mail_archive { bot_pairs }` once found none (`mailBotPairs.js` `listed`).
 */
function listed(store) {
  if (typeof store?.treeEntries === "function" || typeof store?.treeManifest !== "function") return store;
  const listing = servedListingStore(store);
  return Object.assign(Object.create(store), { treeEntries: () => listing.treeEntries() });
}

const folderOf = (cardPath) => cardPath.slice(0, cardPath.lastIndexOf("/"));

/** The bot this line is from: the one `as` names, the one its mailbox joined as, or the connection's only bot. */
export async function senderOf(store, request, mailboxName) {
  if (store.actor?.helper) return null;
  const bots = await boundBotsOf(store);
  if (bots.length === 0) return null;
  const named = request.as !== undefined ? mailName(request.as) : bots.some((each) => each.bot === mailboxName) ? mailboxName : null;
  if (named) return bots.some((each) => each.bot === named) ? named : null;
  return bots.length === 1 ? bots[0].bot : null;
}

/**
 * Where this `write mail` call's line goes when it is bot-to-bot: `{path, other}`, `{error}` for a line to
 * `mail/direct` that names no bot, or null to leave the call as it is.
 */
export async function botPairTarget(store, args, { mailboxName = null } = {}) {
  const request = args?.mail;
  if (!request || typeof request !== "object" || typeof args.path !== "string" || request.join !== undefined) return null;
  // Mail to a position is the position's (SUPA-234), wherever it is written.
  if (typeof request.to === "string" && request.to.startsWith("role:")) return null;
  const path = args.path.trim();
  const toDirect = DIRECT.test(path);
  const pairNamed = botPairNames(path);
  const folderMail = botFolderMail(path);
  if (!toDirect && pairNamed === null && folderMail === null) return null;
  const sender = await senderOf(store, request, mailboxName);
  if (sender === null) return toDirect ? { error: 'mail to "mail/direct" with a bot\'s name is sent by a bound bot: pass as (the bot you write as), or bind this connection with manage area { bind_bot }' } : null;
  const cards = await botCards(listed(store)).catch(() => []);
  const isBot = (name) => typeof name === "string" && cardByMailName(cards, name) !== null;
  let other = null;
  if (toDirect) {
    other = typeof request.to === "string" ? mailName(request.to) : null;
    if (!other || other === "everyone") return { error: 'mail to "mail/direct" names who it is for: to: "role:<position>" for a position, or to: "<bot\'s mail name>" for a bot' };
    if (!isBot(other)) return { error: `refused: "${request.to}" is no bot with a card here. Pass a bot's mail name, or to: "role:<position>" for a position` };
  } else if (pairNamed !== null) {
    if (!pairNamed.includes(sender)) return { error: `refused: ${path} is mail between ${pairNamed[0]} and ${pairNamed[1]} only, and you write as ${sender}. To bring three or more bots together, start a group: path "inbox/mail/groups", group "<what it is for>", members ["${pairNamed[0]}", "${pairNamed[1]}"]` };
    other = pairNamed.find((name) => name !== sender);
  } else {
    // The folder's bot, by its card there, and the note's own name: the sender is one, the other is a bot too.
    const folderCard = cards.find((card) => typeof card?.path === "string" && folderOf(card.path) === folderMail.folder);
    const folderBot = folderCard ? cardMailName(folderCard) : null;
    if (folderBot === null || folderBot === folderMail.name) return null;
    if (sender === folderMail.name) other = folderBot;
    else if (sender === folderBot) other = folderMail.name;
    else return null;
    if (!isBot(other)) return null;
  }
  const pair = botPairPath(sender, other);
  const cardsOf = [sender, other].map((name) => cardByMailName(cards, name)?.path).filter((each) => typeof each === "string");
  return pair === null ? null : { path: pair, other, sender, cards: cardsOf, named: toDirect || pairNamed !== null ? null : path };
}

const textOf = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");

/**
 * Whether the note a line names is an old half that still holds its mail (not moved yet by `mail_archive { bot_pairs }`):
 * its threads are there, so a line in it stays there until the move, which then merges it with the rest.
 */
export async function stillHoldsMail(store, scope, rules, overrides, path) {
  if (typeof path !== "string") return false;
  const read = await toolReadNote(store, scope, rules, overrides, path);
  if (read?.isError) return false;
  return mailLib.parseMail(read.opened?.text ?? textOf(read)).events.length > 0;
}

/**
 * Makes the pair note on its first line; null when it is there, else the refusal's text. Its visibility is its folder's,
 * narrowed to private where either bot's card is not team: never wider than the bots' own folders, where this mail lived.
 */
export async function makePairNote(store, scope, rules, overrides, path, cards = []) {
  const read = await toolReadNote(store, scope, rules, overrides, path);
  if (!read?.isError) return null;
  const said = textOf(read);
  if (!/not found/i.test(said)) return said;
  const [a, b] = botPairNames(path);
  const folder = effectiveVisibility(path, rules, overrides);
  let narrow = false;
  if (folder === "team") {
    for (const card of cards) {
      const seen = await toolReadNote(store, scope, rules, overrides, card);
      if (seen?.isError || /^visibility: (\S+)$/m.exec(textOf(seen))?.[1] !== "team") narrow = true;
    }
  }
  const written = await toolWriteNote(store, scope, rules, overrides, { path, content: `# Mail between ${a} and ${b}\n`, summary: "made this bot conversation", ...(narrow ? { visibility: "private" } : {}) }, { mailOwn: true, mustCreate: true });
  if (!written?.isError) return null;
  // Two first lines at once: the other made it.
  const again = await toolReadNote(store, scope, rules, overrides, path);
  return again?.isError ? textOf(written) : null;
}

/**
 * `write mail` for a line between two bots: written in their one note through `send` (the ordinary mail path), the
 * mailbox joined elsewhere left behind and the bot kept as `as`. Null to leave the call as it is: not bot-to-bot, an
 * old half that still holds its mail (its threads are there until `mail_archive { bot_pairs }` merges it), or a pair
 * note this connection cannot make when the line named an old half, which then takes it as before.
 */
export async function sendBotPairMail(store, scope, rules, overrides, args, send) {
  const box = typeof args?.mailbox === "string" && typeof store.mail?.get === "function" ? await store.mail.get(args.mailbox).catch(() => null) : null;
  const pair = await botPairTarget(store, args, { mailboxName: box?.name ?? null });
  if (pair === null) return null;
  if (pair.error) return toolError(pair.error);
  if (pair.named && (await stillHoldsMail(store, scope, rules, overrides, pair.named))) return null;
  const made = await makePairNote(store, scope, rules, overrides, pair.path, pair.cards);
  if (made) return pair.named ? null : toolError(made);
  const { mailbox: _old, ...rest } = args;
  const moved = { ...rest, path: pair.path, mail: { ...args.mail, as: pair.sender }, ...(box?.path === pair.path ? { mailbox: args.mailbox } : {}) };
  const result = await send(moved);
  if (result?.isError || args.path.trim() === pair.path) return result;
  return withActivityHint(toolText(`${result.content[0].text}\nmail: kept in ${pair.path}, the one note for mail between ${pair.sender} and ${pair.other}`), activityHintOf(result));
}
