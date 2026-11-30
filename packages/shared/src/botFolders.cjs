"use strict";

/**
 * Bots grouped by whose they are (Dev2, 2026-11-28: "Bots grouped by owner"): a bot's folder is
 * `bots/<owner>/<bot>/` (`bots/seyi/muse/`, `bots/shyoh/muse/`), so two people may each have a Muse. The older
 * `bots/<bot>/` folders are still read, so nothing breaks before a workspace's folders move.
 *
 * - **A name is unique only inside one owner's folder.** A second Muse for the same person is refused: "call it Muse 2
 *   or rename it".
 * - **A bot's mail name** (what its mail lines are signed with, and what its webhook and its login binding are kept
 *   under) is written on its card as `mail_name:`. A card without one keeps the name its folder gives it, which is
 *   the one every existing bot already has (`muse`, `beth`), so no mail line, webhook or binding changes. A new bot
 *   whose name another owner's bot already uses gets `<bot>-<owner>` (Shyoh's Muse: `muse-shyoh`), so mail names stay
 *   unique across the workspace.
 * - **A name is looked up for whoever says it**: when Shyoh says "Muse" it is `bots/shyoh/...`. Only when the speaker
 *   has no bot of that name does it fall back to the one bot of that name elsewhere, and a name two other owners share
 *   is refused with both listed. `Muse (@shyoh)` names the owner outright, which is how an area's `owner:` line says
 *   which Muse holds it once two exist.
 * - **A bot is shown by its name**, and as "Shyoh's Muse" only where two bots share the name.
 *
 * Pure and dependency-free beyond the mail-name rule (`mailJoinName.cjs`), so the gateway, the workspace object and the
 * app read the same answers from the same cards.
 */

const { mailJoinName } = require("./mailJoinName.cjs");
const { isNotePath, withoutTextExtension } = require("./fileKinds.cjs");

/** The folder bots live in, beside the Areas folder. */
const BOTS_FOLDER = "bots";
/** Folders inside a bot's own folder, never a bot's name in an owner's folder (`bots/muse/mail/`). */
const BOT_INSIDE = new Set(["mail", "helpers", "routines"]);
/** The card's own note in a bot's folder. */
const ABOUT = "about.md";

const word = (value) => (typeof value === "string" ? value.trim() : "");

/** `Finance Bot` → `finance-bot`, `@Shyoh` → `shyoh`: a folder's name. */
function folderSlug(name) {
  const slug = word(name)
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "someone" : slug;
}

/** `@Shyoh` → `@shyoh`, `shyoh` → `@shyoh`; "" for nobody. */
function handleOf(owner) {
  const bare = word(owner).replace(/^@+/, "").toLowerCase();
  return /^[a-z0-9][a-z0-9_.-]{0,39}$/.test(bare) ? `@${bare}` : "";
}

/** The name before a card's first ` · ` (`Tex Quality · Tex reply quality` → `Tex Quality`), or the whole name. */
function shortName(name) {
  const parts = word(name).split(/\s+·\s+/);
  return (parts[0] ?? "").trim() || word(name);
}

/**
 * A bot as it is written in an owner line or a lookup: `Muse (@shyoh)` → `{name: "Muse", owner: "@shyoh"}`, `Muse`
 * → `{name: "Muse", owner: null}`.
 */
function parseBotRef(raw) {
  const text = word(raw);
  const match = /^(.*?)\s*\(\s*(@[A-Za-z0-9][A-Za-z0-9_.-]{0,39})\s*\)$/.exec(text);
  if (match === null || match[1].trim() === "") return { name: text, owner: null };
  return { name: match[1].trim(), owner: handleOf(match[2]) };
}

/** `{name: "Muse", owner: "@shyoh"}` → `Muse (@shyoh)`; the bare name with no owner. */
function botRef(name, owner) {
  const handle = handleOf(owner);
  return handle === "" ? word(name) : `${word(name)} (${handle})`;
}

/**
 * What a path is when it is a bot's card under `botsHome`: `{owner, slug, folder}` (owner the owner folder's name,
 * null for the older `bots/<bot>/about.md`), else null. `bots/<x>/<y>/about.md` is an owner's bot unless `<y>` is a
 * folder a bot keeps inside its own (`mail`, `helpers`, `routines`); `isOwnerFolder` can say no where `<x>` is itself
 * a bot (its card is there).
 */
function botCardShape(path, botsHome, isOwnerFolder = () => true) {
  if (typeof path !== "string") return null;
  const home = String(botsHome ?? BOTS_FOLDER).replace(/\/+$/, "");
  if (!path.startsWith(`${home}/`) || !path.toLowerCase().endsWith(`/${ABOUT}`)) return null;
  const parts = path.slice(home.length + 1, -(ABOUT.length + 1)).split("/");
  if (parts.some((part) => part === "")) return null;
  if (parts.length === 1) return { owner: null, slug: parts[0], folder: `${home}/${parts[0]}` };
  if (parts.length === 2 && !BOT_INSIDE.has(parts[1].toLowerCase()) && isOwnerFolder(`${home}/${parts[0]}`)) {
    return { owner: parts[0], slug: parts[1], folder: `${home}/${parts[0]}/${parts[1]}` };
  }
  return null;
}

/**
 * Every card among `notes` (with its props), as `{path, folder, slug, ownerFolder, props}`. A folder holding a card
 * of its own (`bots/muse/about.md`) is a bot, so a deeper `bots/muse/<x>/about.md` is not an owner's bot. A card
 * outside `botsHome` (where bots lived before: `areas/bots/<bot>/about.md`, `areas/people/<bot>.md`) is a bot of
 * nobody's folder, named by its own; the caller names only cards there.
 *
 * @param {Array<{path: string, props?: Record<string, unknown> | null}>} notes
 */
function botCardsOf(notes, botsHome) {
  const home = String(botsHome ?? BOTS_FOLDER).replace(/\/+$/, "");
  const flat = new Set();
  for (const note of notes ?? []) {
    const shape = botCardShape(note?.path, home, () => false);
    if (shape !== null) flat.add(shape.folder);
  }
  const out = [];
  const older = [];
  for (const note of notes ?? []) {
    if (typeof note?.path !== "string") continue;
    const shape = botCardShape(note.path, home, (folder) => !flat.has(folder));
    if (shape !== null) {
      out.push({ path: note.path, folder: shape.folder, slug: shape.slug, ownerFolder: shape.owner, props: note.props ?? {} });
    } else if (!note.path.startsWith(`${home}/`) && isNotePath(note.path)) {
      const folder = note.path.toLowerCase().endsWith(`/${ABOUT}`) ? note.path.slice(0, -(ABOUT.length + 1)) : withoutTextExtension(note.path);
      older.push({ path: note.path, folder, slug: folder.slice(folder.lastIndexOf("/") + 1), ownerFolder: null, props: note.props ?? {} });
    }
  }
  // Newest home first: the bots folder, then a card folder in the Areas folder's `bots/`, then a `people/` note.
  older.sort((a, b) => Number(!a.path.toLowerCase().endsWith(`/${ABOUT}`)) - Number(!b.path.toLowerCase().endsWith(`/${ABOUT}`)));
  return [...out, ...older];
}

/** Whose bot a card is: its `belongs_to:` handle, else its owner folder's; "" for nobody. */
function cardOwner(card) {
  return handleOf(card?.props?.belongs_to) || (card?.ownerFolder ? handleOf(card.ownerFolder) : "");
}

/** The name a card's bot signs its mail with: its `mail_name:`, else its folder's name. */
function cardMailName(card) {
  const said = word(card?.props?.mail_name);
  return mailJoinName(said !== "" ? said : (card?.slug ?? ""));
}

/** The name a card's bot is called by: its `holder:`'s short name, else its folder's. */
function cardName(card) {
  const holder = word(card?.props?.holder);
  return holder !== "" ? shortName(holder) : word(card?.slug);
}

/** Whether `card` answers to `name` (its words, its short name or its folder's name, ignoring case). */
function answersTo(card, name) {
  const asked = word(name).toLowerCase();
  if (asked === "") return false;
  const slug = folderSlug(asked);
  const short = folderSlug(shortName(asked));
  const holder = word(card?.props?.holder);
  const names = [holder, shortName(holder), card?.slug ?? ""].filter((each) => each !== "");
  return names.some((each) => each.toLowerCase() === asked || folderSlug(each) === slug || folderSlug(each) === short);
}

/**
 * The card `raw` names for `speaker`: `{card}`, `{ambiguous: [cards]}` when the name is shared and the speaker has
 * none of it, or null. `raw` may name its owner (`Muse (@shyoh)`), and `owner` says it too (a bot's `whose`).
 */
function findBotCard(cards, raw, { speaker = "", owner = "" } = {}) {
  const ref = parseBotRef(raw);
  const named = (cards ?? []).filter((card) => answersTo(card, ref.name));
  const whose = ref.owner || handleOf(owner);
  if (whose !== "") {
    const theirs = named.filter((card) => cardOwner(card) === whose);
    return theirs.length === 0 ? null : { card: newest(theirs) };
  }
  if (named.length === 0) {
    // A mail name answers for its one bot (`muse-shyoh`), as a webhook or a login binding names it.
    const byMail = cardByMailName(cards, ref.name);
    return byMail === null ? null : { card: byMail };
  }
  // The speaker is every handle they answer to: a changed username keeps its old name, so `bots/old/` is still theirs.
  const mes = new Set((Array.isArray(speaker) ? speaker : [speaker]).map(handleOf).filter((each) => each !== ""));
  const mine = named.filter((card) => mes.has(cardOwner(card)));
  if (mine.length > 0) return { card: newest(mine) };
  const owners = new Set(named.map(cardOwner));
  // One bot of the name (an old flat folder and its moved copy are the same owner's, kept once).
  if (owners.size === 1) return { card: newest(named) };
  return { ambiguous: named };
}

/** Of one owner's cards of a name, the one in an owner folder (where it moved) before an old flat one. */
function newest(cards) {
  return cards.find((card) => card.ownerFolder !== null) ?? cards[0];
}

/** The card whose bot signs its mail `mail` (lower-case mail name), or null. */
function cardByMailName(cards, mail) {
  const asked = mailJoinName(mail);
  const found = (cards ?? []).filter((card) => cardMailName(card) === asked);
  return found.length === 0 ? null : newest(found);
}

/**
 * Another owner's card that signs with `card`'s mail name, or null. A mail name is an identity (what a bound login
 * signs as, what a webhook is kept under), so a card claiming one another owner's bot already has is never bound: a
 * card written by hand with `mail_name: finance` must not make its login Finance.
 */
function mailNameTaken(cards, card) {
  const mail = cardMailName(card);
  const owner = cardOwner(card);
  return (cards ?? []).find((other) => other.path !== card?.path && cardMailName(other) === mail && cardOwner(other) !== owner) ?? null;
}

/**
 * The mail name a new bot gets: its own name's, unless another owner's bot already signs with it, then
 * `<bot>-<owner>` (Shyoh's Muse: `muse-shyoh`), and a number after that if even that is taken.
 */
function newBotMailName(cards, name, owner) {
  const taken = new Set((cards ?? []).map(cardMailName));
  const base = mailJoinName(shortName(name));
  if (!taken.has(base)) return base;
  const handle = handleOf(owner).replace(/^@/, "");
  const owned = handle === "" ? base : mailJoinName(`${base}-${handle}`);
  if (!taken.has(owned)) return owned;
  for (let at = 2; at < 100; at += 1) {
    const numbered = mailJoinName(`${owned.slice(0, 20)}-${at}`);
    if (!taken.has(numbered)) return numbered;
  }
  return owned;
}

/** The refusal for a second bot of a name in one owner's folder, or null when the name is free there. */
function sameOwnerClash(cards, name, owner) {
  const whose = handleOf(owner);
  const clash = (cards ?? []).find((card) => answersTo(card, name) && cardOwner(card) === whose);
  if (clash === undefined) return null;
  const said = shortName(name);
  return `${whose === "" ? "This workspace" : whose} already has a bot called ${cardName(clash)}. Call it ${said} 2 or rename it.`;
}

/** Whether another card's bot is called what `card`'s is. */
function nameShared(cards, card) {
  const name = cardName(card).toLowerCase();
  const owner = cardOwner(card);
  return (cards ?? []).some((other) => other !== card && cardName(other).toLowerCase() === name && cardOwner(other) !== owner);
}

/** `@shyoh` → `Shyoh`. */
function ownerWord(owner) {
  const bare = handleOf(owner).replace(/^@/, "");
  return bare === "" ? "" : `${bare[0].toUpperCase()}${bare.slice(1)}`;
}

/** How a bot is shown: "Muse", or "Shyoh's Muse" where another owner's bot is also called Muse. */
function botShownName(cards, card) {
  const name = cardName(card);
  const owner = ownerWord(cardOwner(card));
  return owner !== "" && nameShared(cards, card) ? `${owner}'s ${name}` : name;
}

/** How an area's `owner:` or `delegate:` line names a bot: `Muse`, or `Muse (@shyoh)` where the name is shared. */
function botOwnerLine(cards, card) {
  const owner = cardOwner(card);
  return owner !== "" && nameShared(cards, card) ? botRef(cardName(card), owner) : cardName(card);
}

/**
 * Where a new card goes: `bots/<owner>/<bot>/about.md`, or `bots/<bot>/about.md` for a bot that names nobody.
 */
function newCardPath(botsHome, name, owner) {
  const home = String(botsHome ?? BOTS_FOLDER).replace(/\/+$/, "");
  const handle = handleOf(owner).replace(/^@/, "");
  const slug = folderSlug(shortName(name));
  return handle === "" ? `${home}/${slug}/${ABOUT}` : `${home}/${handle}/${slug}/${ABOUT}`;
}

/**
 * The mail name an area's holder line (`Muse`, `Muse (@shyoh)`) reaches, read through the cards: the card's mail name
 * where one card is found, else the name's own (what every bot had before owner folders). `speaker` is who said it
 * (an owner line is said by nobody).
 */
function mailNameFor(cards, holder, speaker = "") {
  const found = findBotCard(cards, holder, { speaker });
  if (found?.card) return cardMailName(found.card);
  const ref = parseBotRef(holder);
  return mailJoinName(ref.owner ? `${shortName(ref.name)}-${ref.owner.slice(1)}` : ref.name);
}

module.exports = {
  BOTS_FOLDER,
  answersTo,
  botCardShape,
  botCardsOf,
  botOwnerLine,
  botRef,
  botShownName,
  cardByMailName,
  cardMailName,
  cardName,
  cardOwner,
  findBotCard,
  folderSlug,
  handleOf,
  mailNameFor,
  mailNameTaken,
  nameShared,
  newBotMailName,
  newCardPath,
  parseBotRef,
  sameOwnerClash,
  shortName,
};
