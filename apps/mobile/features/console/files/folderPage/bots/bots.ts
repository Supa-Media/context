/**
 * The Areas folder's bots and the mail between them, as the Bots and Mail views draw them (the owner, 2026-11-25:
 * "how can I view all the bots we have, view the conversations happening across bots, and maybe even talk to a bot
 * directly inside of context"). Pure: no React, no storage.
 *
 * - **A bot** is a card: `bots/<bot>/about.md` in the Areas folder, or an older agent card in `people/` that says
 *   `bot:`. It is somebody's (`belongs_to:`), holds the areas that name it owner or delegate, and may list where its
 *   person lets it work, each with a cap on its week (`works_in:`, `@context/shared/src/areaRoutines.cjs`).
 * - **A conversation** is one mail note: `<area>/mail/<sender>.md` with whoever holds the area, or
 *   `bots/<bot>/mail/<sender>.md` with that bot. Mail, never a live chat: a bot answers when it answers, and what it
 *   thinks in between is in its own app, not here.
 */

import { areaRoutineOf, isAssistant, parseWorksIn } from "@context/shared/src/areaRoutines.cjs";
import { refreshAsk } from "@context/shared/src/botRelay.cjs";
import { mailJoinName } from "@context/shared/src/areaBots.cjs";
import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import type { ListNote, PropertyValue } from "../../listBlock/model";
import { botOwnerLine, botShownName, cardMailName, cardOwner, findBotCard } from "@context/shared/src/botFolders.cjs";
import { backupOf, runtimeLabel } from "@context/shared/src/botPresence.cjs";
import { botCardsIn, botsFolder, botsFolderOfBot, cardOf, cardSlug, isBotCardPath, type Card } from "../cards";
import { areaTitle } from "../noteLines";
import type { AreaNode, AreaReader } from "../areaSeat";
import { AREAS } from "../areasHere";
import { senderOf } from "../areaMail";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import { environmentOfCard, runOfCard } from "./runSetup";

export interface BotArea {
  readonly folder: string;
  readonly title: string;
  /** Owns it outright, or acts for its person owner. */
  readonly role: "owner" | "delegate";
  /** Whether it is that person's executive assistant, rather than a bot acting for them in this area only. */
  readonly assistant?: boolean;
  /** Its share of the bot's week here, or null for none. */
  readonly cap: number | null;
  /** The area's modes, named in its setup prompt. */
  readonly modes: readonly string[];
  /** The person it acts for here, as a delegate. */
  readonly actsFor?: string;
}

export interface Bot {
  /** The words its card says, `Tex Quality · Tex reply quality`. */
  readonly name: string;
  /** How it is shown: its name, or "Shyoh's Muse" where another owner's bot shares it (`botFolders.cjs`). */
  readonly shown: string;
  /** How an area's owner or delegate line names it: `Muse`, or `Muse (@shyoh)` where the name is shared. */
  readonly ownerLine: string;
  /**
   * Its mail name: its card's `mail_name:`, else its folder, `tex-quality` (as the gateway's mail watch reads it,
   * `cardFolderBot`). What its mail is signed with and its webhook is kept under.
   */
  readonly slug: string;
  readonly card: Card & { readonly path: string };
  /** Its person, `@seyi`; "" when the card names nobody. */
  readonly whose: string;
  /** Whether the reader is its person, who alone sets where it works and its caps. */
  readonly mine: boolean;
  readonly areas: readonly BotArea[];
  /** Its own mail folder: `bots/<bot>/mail`, for writing to it outside any area. */
  readonly mailFolder: string;
  /** How it runs and what it may spend, as its card says (`runSetup.ts`); drawn only under the bot runner flag. */
  readonly run?: RunSettings;
  /** The environment its Cloudflare runs get, as its card's `environment:` line names it (`botEnvironment.cjs`), or null. */
  readonly environment?: string | null;
}

export interface Conversation {
  readonly path: string;
  /** Where it is kept: the area's folder, or the bot's. */
  readonly place: string;
  readonly placeTitle: string;
  /** Who wrote it, from the note's name (`seyi`, `grok-bot`). */
  readonly sender: string;
  /** Who it is with: the area's bot or owner, or the bot whose folder it is in; null when nobody holds the area. */
  readonly with: string | null;
  /** Whether both sides are bots. */
  readonly botToBot: boolean;
  /** Whether the reader wrote it. */
  readonly mine: boolean;
}

function word(value: PropertyValue | undefined): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return (value[0] ?? "").trim();
  return "";
}

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase() && (a ?? "").trim() !== "";

/** Every bot card the reader can see, its own first. `app` says which areas there are; with none, a bot holds none. */
export function botsOf(root: string, notes: readonly ListNote[], me: string | undefined, app: AreaReader | null = AREAS): Bot[] {
  // Each bot is its card: two owners' Muses are two bots (bots grouped by owner, Dev2 2026-11-28).
  const cards = botCardsIn(root, notes);
  const tree = app?.areaTree(root, root, notes);
  const out: Bot[] = [];
  const seen = new Set<string>();
  for (const found of cards) {
    const slug = cardMailName(found);
    if (seen.has(slug)) continue;
    seen.add(slug);
    const name = word(found.props.holder as PropertyValue | undefined) || found.slug;
    const card = cardOf(name, "agent", root, notes, found.path);
    // An area's owner or delegate line names this bot when it finds this card (`Muse`, `Muse (@shyoh)`, `muse-shyoh`).
    const isThis = (who: string | null | undefined) => {
      if (who == null || who.trim() === "" || who.trim().startsWith("@")) return false;
      const named = findBotCard(cards, who);
      if (named !== null && "card" in named) return named.card.path === found.path;
      // A plain name two owners share reaches the one whose mail name is the name's own, as the workspace routes it.
      return named !== null && mailJoinName(who) === slug;
    };
    const works = parseWorksIn(notes.find((note) => note.path === card.path)?.properties.works_in);
    const areas: BotArea[] = [];
    const walk = (node: AreaNode) => {
      const { seat } = node;
      const role = isThis(seat.ownOwner) ? "owner" : isThis(seat.delegate) && seat.owner !== null && seat.owner.startsWith("@") ? "delegate" : null;
      if (role !== null) {
        const entry = works?.find((item) => item.area.toLowerCase() === seat.folder.toLowerCase());
        areas.push({ folder: seat.folder, title: seat.folder === root ? "The whole workspace" : areaTitle(seat.name), role, cap: entry?.cap ?? null, modes: seat.modes, ...(role === "delegate" && seat.owner !== null ? { actsFor: seat.owner, ...(isAssistant(seat.delegate, cardOf(seat.owner, "person", root, notes).assistant) ? { assistant: true } : {}) } : {}) });
      }
      for (const child of node.areas) walk(child);
    };
    if (tree !== undefined) walk(tree);
    out.push({ name, shown: botShownName(cards, found), ownerLine: botOwnerLine(cards, found), slug, card, whose: card.belongsTo || cardOwner(found), mine: me !== undefined && same(card.belongsTo || cardOwner(found), me), areas, mailFolder: mailFolderOf(root, card.path, name), run: runOfCard(found.props, card.bot), environment: environmentOfCard(found.props) });
  }
  return out.sort((a, b) => Number(b.mine) - Number(a.mine) || a.whose.localeCompare(b.whose) || a.name.localeCompare(b.name));
}

/** A bot's mail folder: beside its card where that is in a bots folder, else in the bots folder beside the Areas folder. */
function mailFolderOf(root: string, cardAt: string, name: string): string {
  return isBotCardPath(root, cardAt) ? `${cardAt.slice(0, -"/about.md".length)}/mail` : `${botsFolder(root)}/${cardSlug(name)}/mail`;
}

/**
 * The bots with a saved webhook reached by it, whatever their card's `reach:` says. A bot that sets its webhook from
 * its setup prompt saves it on the account server and may never write `reach: webhook` on its card (Dev, 2026-11-27:
 * "these bots say they setup their webhooks but it still shows as setup in mail"), and a saved webhook is what
 * Context calls. `hooked` holds the bots' names as the webhook list keeps them (`mailJoinName`); undefined while it loads.
 */
export function withHooks(bots: readonly Bot[], hooked: ReadonlySet<string> | undefined): Bot[] {
  if (hooked === undefined) return [...bots];
  return bots.map((bot) => (bot.card.reach !== "webhook" && (hooked.has(mailJoinName(bot.name)) || hooked.has(bot.slug)) ? { ...bot, card: { ...bot.card, reach: "webhook" } } : bot));
}

/** Every mail note in the Areas folder and the bots folders the reader can see, each with who is on either side. */
export function conversationsOf(root: string, notes: readonly ListNote[], bots: readonly Bot[], me: string | undefined, app: AreaReader | null = AREAS): Conversation[] {
  const prefix = root === "" ? "" : `${root}/`;
  const tree = app?.areaTree(root, root, notes);
  const holderOf = new Map<string, string | null>();
  const walk = (node: AreaNode) => {
    const { seat } = node;
    const owner = seat.ownOwner ?? seat.owner;
    holderOf.set(seat.folder, owner !== null && owner.startsWith("@") ? (seat.delegate ?? owner) : owner);
    for (const child of node.areas) walk(child);
  };
  if (tree !== undefined) walk(tree);
  const isBot = (who: string | null) => who !== null && bots.some((bot) => bot.slug === cardSlug(who) || cardSlug(bot.name) === cardSlug(who));
  const out: Conversation[] = [];
  for (const note of notes) {
    if (!isNotePath(note.path)) continue;
    const match = /^(.+)\/mail\/([^/]+)$/.exec(note.path);
    if (match === null) continue;
    const place = match[1]!;
    const botFolder = botsFolderOfBot(root, place, notes) !== null;
    if (!botFolder && !note.path.startsWith(prefix)) continue;
    const bot = botFolder ? bots.find((each) => each.mailFolder === `${place}/mail`) : undefined;
    if (botFolder && bot === undefined) continue;
    if (!botFolder && !holderOf.has(place)) continue;
    const sender = senderOf(note.path);
    const other = bot !== undefined ? bot.ownerLine : (holderOf.get(place) ?? null);
    out.push({
      path: note.path,
      place,
      placeTitle: bot !== undefined ? `${bot.shown}'s mail` : `${place === root ? "Workspace" : areaTitle(place.slice(place.lastIndexOf("/") + 1))} mail`,
      sender,
      with: other,
      botToBot: isBot(sender) && isBot(other),
      mine: me !== undefined && cardSlug(me) === sender,
    });
  }
  return out;
}

/** The conversations a bot is in: written by it, or with it. */
export function mailOfBot(bot: Bot, conversations: readonly Conversation[]): Conversation[] {
  // Its mail name; its name's too, unless another owner's bot shares the name (that one's mail is not this bot's).
  const slugs = new Set(bot.shown === bot.name ? [bot.slug, cardSlug(bot.name)] : [bot.slug, cardSlug(bot.ownerLine)]);
  return conversations.filter((each) => slugs.has(each.sender) || (each.with !== null && slugs.has(cardSlug(each.with))));
}

/** The routine notes of the areas a bot holds: `<area>/routines/<how often>/<name>.md`. */
export function routinesOfBot(bot: Bot, root: string, notes: readonly ListNote[]): { path: string; name: string; how: string; area: string }[] {
  const areas = new Map(bot.areas.map((area) => [area.folder, area.title]));
  const out: { path: string; name: string; how: string; area: string }[] = [];
  for (const note of notes) {
    const routine = areaRoutineOf(note.path, root);
    if (routine === null || !areas.has(routine.area)) continue;
    const name = routine.name.replace(/[-_]+/g, " ");
    out.push({ path: note.path, name: name.charAt(0).toUpperCase() + name.slice(1), how: routine.cadence === null ? `"${routine.folder}" isn't a schedule` : routine.folder.replace(/-/g, " "), area: areas.get(routine.area) ?? routine.area });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** The note a reader writes to a bot in, outside any area: `bots/<bot>/mail/<me>.md`. */
export function botMailNote(bot: Bot, me: string): string {
  return `${bot.mailFolder}/${cardSlug(me)}.md`;
}

/**
 * What Refresh mails a bot: its own picture for its card, every time, and Context's current setup, the relay routine
 * and its bound login (`packages/shared/src/botRelay.cjs`; Dev, 2026-11-26: "make sure that the refresh button here
 * sends these new instructions"; 2026-11-27: "are we telling bots to update their photos in the refresh?"). `card` is
 * the card's path, so the bot writes its picture to the right note.
 */
export function refreshAskFor(name: string, workspace?: string, card?: string): string {
  return refreshAsk(name, workspace, card);
}

/** What a bot's card states (agent mail v2, change 7): how it runs and wakes, and its same-owner backup. */
export interface CardFacts {
  /** How it runs: "Loop", "Webhook", "Local runner". Its cadence is said once, in Setup. */
  readonly runs: string;
  /** Its backup's name as the card writes it, or null for none. */
  readonly backup: string | null;
  /** Why the backup isn't used (another person's bot, no such bot), or null when it is. */
  readonly backupRefused: string | null;
}

export function cardFacts(bot: Bot, root: string, notes: readonly ListNote[]): CardFacts {
  const runtime = bot.card.runtime ?? (bot.card.reach === "webhook" ? "webhook" : "loop");
  const runs = runtimeLabel(runtime);
  const cards = botCardsIn(root, notes);
  const own = cards.find((card) => card.path === bot.card.path);
  const backup = own === undefined ? null : backupOf(cards, own);
  return { runs, backup: backup?.name ?? null, backupRefused: backup !== null && "refused" in backup ? backup.refused : null };
}
