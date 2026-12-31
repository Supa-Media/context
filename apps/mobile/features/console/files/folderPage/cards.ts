/**
 * The card that says how to reach a person, an agent or a bot, and where it is kept. Pure: no React, no storage.
 *
 * How to reach a holder is kept once per workspace, not per seat (the owner,
 * 2026-11-23: "per workspace, and everyone with access to the workspace should
 * see details"): a note per holder in the Areas folder's `people/` folder,
 * whose own `about.md` says `area: false`, or a bot's own folder in `bots/`. A
 * login is never written there; an agent's card names the vault item that
 * holds it. See `docs/decisions/app-and-console/areas-as-seats.md`.
 *
 * It belongs to Context, not to Areas or Organization, so both can be taken
 * out and a card still reads (`docs/decisions/app-and-console/areas-apart.md`).
 */

import { botKind, botLabel, reachKind, type ReachKind } from "@context/shared/src/areaBots.cjs";
import { botShortName, isAssistant } from "@context/shared/src/areaRoutines.cjs";
import { botCardShape, botCardsOf, findBotCard, type BotCard } from "@context/shared/src/botFolders.cjs";
import { botRuntime, checkMinutes, isPaused, managedBatchOf, type BotRuntime } from "@context/shared/src/botPresence.cjs";
import type { ListNote } from "../listBlock/model";
import { ABOUT_NOTE } from "../paths";
import { inside, list, text, type Change } from "./noteLines";

/** The folder in the Areas folder that held the how-to-reach cards; still read, and a person's card stays there. */
export const PEOPLE_FOLDER = "people";
/**
 * The folder beside the Areas folder that holds one folder per bot, `bots/<bot>/about.md` its card and `mail/` its
 * mail (the owner, 2026-11-25: "areas/bots should replace areas/people", then "top level bots yes"). A new bot's card
 * is written there; one still in the Areas folder's own `bots/` or in `people/` is read and changed where it is.
 */
export const BOTS_FOLDER = "bots";

/** How to reach one holder, person or agent: one note in `people/`. */
export interface Card {
  /** The owner word it is for, as an owner line writes it: `@dev2`, `Claude Code`. */
  readonly holder: string;
  readonly kind: "person" | "agent";
  readonly phone: string;
  readonly email: string;
  /** An agent's own access notes: where and how it is reached. */
  readonly access: string;
  /** The vault item holding an agent's login: a name only, never the login. */
  readonly vault: string;
  /**
   * The kind of bot an agent is (`grok`), or "" for a plain agent. A bot is
   * somebody's (`belongsTo`, a person's handle) and is given a prompt that
   * names the area it holds (`@context/shared/src/areaBots.cjs`, the owner,
   * 2026-11-25). How Context reaches it is `reach`; its webhook, if any, is
   * kept sealed on the server and never on the card.
   */
  readonly bot: string;
  readonly belongsTo: string;
  /** A person's executive assistant, as their card's `delegate:` line names it. */
  readonly assistant?: string;
  readonly reach: ReachKind;
  /**
   * A bot's logo: the name of a picture stored in the workspace, which the
   * bot puts there itself on its first session, or anyone who can edit the
   * card uploads (the owner, 2026-11-25). "" draws the robot.
   */
  readonly avatar: string;
  /**
   * Its logo on a dark screen, for a logo that doesn't read on both (Dev, 2026-11-27: Grok Bot's white mark vanished
   * on light); "" or left out draws `avatar` in both themes.
   */
  readonly avatarDark?: string;
  /**
   * The areas its person lets it work in, each with its cap on the bot's week, as the card writes them:
   * `areas/operations/Scorecard · 20%` (`@context/shared/src/areaRoutines.cjs`). Empty: wherever an area names it.
   */
  readonly worksIn?: readonly string[];
  /**
   * What a bot's card states for agent mail v2 (change 7, Seyi 2026-12-05; `@context/shared/src/botPresence.cjs`): how
   * it runs (`runtime:` loop, webhook or runner, else from its reach), minutes between its checks (`checks_every:`, 15
   * with none), the same-owner bot that backs it up (`backup:`, a name as written), and whether it is paused.
   */
  readonly runtime?: BotRuntime;
  readonly checksEvery?: number;
  readonly backup?: string;
  readonly paused?: boolean;
  /**
   * A Context managed bot's mail batch window in minutes (`runs_on: cloudflare`, `batch_minutes:`), left out for a bot
   * that runs itself. Such a bot has no check-in cadence: it reads offline only when it missed a run (Dev, 2026-12-13).
   */
  readonly managedBatch?: number;
}

/** The note name a holder's card is kept under: `@dev2` → `dev2`, `Claude Code` → `claude-code`. */
export function cardSlug(holder: string): string {
  const slug = holder
    .trim()
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "someone" : slug;
}

export function peopleFolder(root: string): string {
  return `${inside(root)}${PEOPLE_FOLDER}`;
}

/**
 * Where bots live: `bots/` at the top of the workspace, wherever the Areas folder is, as the gateway reads them
 * (`botsHome` in `@context/shared/src/areaRoutines.cjs`). A sibling rule sent the bots page to `organization/bots` once
 * Areas moved under `organization/` (Dev2, 2026-12-16), and the bots page and every bot's folder stopped drawing.
 */
export function botsFolder(_root: string): string {
  return BOTS_FOLDER;
}

/** Where bots lived first, inside the Areas folder: `<areas>/bots`. Still read, and a card there is changed there. */
export function legacyBotsFolder(root: string): string {
  return `${inside(root)}${BOTS_FOLDER}`;
}

/**
 * The bots folder `path` is a bot's folder of: `bots/<owner>/<bot>` or `bots/<bot>` beside the Areas folder (bots
 * grouped by owner, Dev2 2026-11-28; `@context/shared/src/botFolders.cjs`), or `<areas>/bots/<bot>` as before; null
 * otherwise. `bots/<owner>` alone is an owner's folder, not a bot's, once it holds bots; `notes` tells them apart.
 */
export function botsFolderOfBot(root: string, path: string, notes?: readonly ListNote[]): string | null {
  const home = botsFolder(root);
  if (botCardShape(`${path}/${ABOUT_NOTE}`, home, () => true) !== null) {
    const rest = path.slice(home.length + 1);
    // `bots/<x>`: a bot's folder, unless notes say it holds bots of its own (`bots/shyoh/muse/about.md`).
    if (!rest.includes("/")) return notes !== undefined && notes.some((note) => botCardShape(note.path, home, () => true)?.owner === rest) && !notes.some((note) => note.path === `${path}/${ABOUT_NOTE}`) ? null : home;
    // `bots/<owner>/<bot>`: an owner's bot, unless `bots/<owner>` is itself a bot (`bots/muse/notes`).
    const owner = `${home}/${rest.slice(0, rest.indexOf("/"))}`;
    return notes !== undefined && notes.some((note) => note.path === `${owner}/${ABOUT_NOTE}`) ? null : home;
  }
  const prefix = `${legacyBotsFolder(root)}/`;
  if (path.startsWith(prefix) && /^[^/]+$/.test(path.slice(prefix.length))) return legacyBotsFolder(root);
  return null;
}

/** Whether `path` is a bot's card: `bots/<owner>/<bot>/about.md` or `bots/<bot>/about.md`, beside the Areas folder or, as before, in it. */
export function isBotCardPath(root: string, path: string): boolean {
  return /\/about\.md$/i.test(path) && botsFolderOfBot(root, path.slice(0, -"/about.md".length)) !== null;
}

/** Every bot card among `notes`, owner folders and the older homes, as `botFolders.cjs` reads them. */
export function botCardsIn(root: string, notes: readonly ListNote[]): BotCard[] {
  const people = `${peopleFolder(root)}/`;
  const found = notes
    .filter((note) => {
      const bot = text(note.properties.bot) !== "" || text(note.properties.kind) === "agent";
      if (!bot) return false;
      if (isBotCardPath(root, note.path)) return true;
      return note.path.startsWith(people) && !note.path.slice(people.length).includes("/") && !note.path.endsWith(`/${ABOUT_NOTE}`);
    })
    .map((note) => ({ path: note.path, props: note.properties as Record<string, unknown> }));
  return botCardsOf(found, botsFolder(root));
}

/**
 * Where `holder`'s card is: the one already written, in `bots/<holder>/about.md` (beside the Areas folder, else in
 * it) or, as before, `people/<holder>.md`. A card nobody has written yet goes in `bots/` for an agent and `people/`
 * for a person.
 */
export function cardPath(root: string, holder: string, notes: readonly ListNote[] = [], kind: Card["kind"] = "agent", speaker = ""): string {
  // A bot's card wherever it is, an owner's folder included, the speaker's own first (`botFolders.cjs`).
  if (kind === "agent") {
    const found = findBotCard(botCardsIn(root, notes), holder, { speaker });
    if (found !== null && "card" in found) return found.card.path;
  }
  const at = (slug: string) => [`${botsFolder(root)}/${slug}/${ABOUT_NOTE}`, `${legacyBotsFolder(root)}/${slug}/${ABOUT_NOTE}`, `${peopleFolder(root)}/${slug}.md`];
  const written = at(cardSlug(holder));
  // A card's words may say more than its folder's name: `Tex Quality · Tex reply quality` is `bots/tex-quality/`
  // (`botShortName`, `@context/shared/src/areaRoutines.cjs`; Dev, 2026-11-26: its logo was drawn as a plain robot).
  const short = botShortName(holder);
  const found = [...written, ...(short === null ? [] : at(cardSlug(short)))].find((path) => notes.some((note) => note.path === path));
  if (found !== undefined) return found;
  return kind === "agent" ? written[0]! : written[2]!;
}

/**
 * The folder in the Areas folder a card at `path` sits in, whose `about.md` must say `area: false` so it is never
 * drawn as an area; null for a card beside the Areas folder, which no area can be mistaken for.
 */
export function cardsFolderOf(root: string, path: string): string | null {
  if (path.startsWith(`${legacyBotsFolder(root)}/`)) return legacyBotsFolder(root);
  if (path.startsWith(`${peopleFolder(root)}/`)) return peopleFolder(root);
  return null;
}

/**
 * `holder`'s card, or an empty one of `kind` when nobody has written it yet. `at` is the card's own path where the
 * caller already found it: a card whose `holder:` words are longer than its folder's name is still that card.
 */
export function cardOf(holder: string, kind: Card["kind"], root: string, notes: readonly ListNote[], at?: string): Card & { readonly creates: boolean; readonly path: string } {
  const path = at ?? cardPath(root, holder, notes, kind);
  const note = notes.find((each) => each.path === path) ?? null;
  const props = note?.properties ?? {};
  const said = text(props.kind);
  return {
    holder,
    kind: said === "person" || said === "agent" ? said : kind,
    phone: text(props.phone),
    email: text(props.email),
    access: text(props.access),
    vault: text(props.vault),
    bot: botKind(text(props.bot)),
    belongsTo: text(props.belongs_to),
    ...(said === "person" && text(props.delegate) !== "" ? { assistant: text(props.delegate) } : {}),
    reach: reachKind(text(props.reach), text(props.bot)),
    avatar: text(props.avatar),
    avatarDark: text(props["avatar-dark"]),
    worksIn: list(props.works_in),
    runtime: botRuntime(props, reachKind(text(props.reach), text(props.bot))),
    checksEvery: checkMinutes(props),
    backup: text(props.backup),
    paused: isPaused(props),
    ...(managedBatchOf(props) === null ? {} : { managedBatch: managedBatchOf(props) as number }),
    creates: note === null,
    path,
  };
}

/**
 * What the panel calls the bot an area's `delegate:` line names: the owner's executive assistant when their own card
 * names the same bot, else a bot that acts for them in this area only. With nobody named, the seat is an assistant's.
 */
export function actingLabel(delegate: string | null, owner: Pick<Card, "assistant"> | null): string {
  return delegate === null || delegate.trim() === "" || isAssistant(delegate, owner?.assistant) ? "Executive assistant" : "Acts for owner";
}

/** The executive assistant a person's card names, or null: who an area of theirs shows when it names no bot. */
export function assistantOf(owner: Pick<Card, "kind" | "assistant"> | null): string | null {
  return owner?.kind === "person" ? owner.assistant ?? null : null;
}

/** Picking no bot for an area whose owner has an executive assistant: the assistant is still shown, so not "Nobody". */
export const NO_OTHER_BOT = "No other bot";

/** The lines a card writes. A person's card has no access lines and an agent's no phone; empty lines are removed. */
export function cardChanges(card: Card): Change[] {
  const v = (value: string) => (value.trim() === "" ? null : value.trim());
  const person = card.kind === "person";
  return [
    ["holder", card.holder.trim()],
    ["kind", card.kind],
    ["phone", person ? v(card.phone) : null],
    ["email", person ? v(card.email) : null],
    // Who acts for a person is each area's delegate now (the owner, 2026-11-25); the card's old lines go.
    ["delegation", null],
    ["delegation_how", null],
    ["access", person ? null : v(card.access)],
    ["vault", person ? null : v(card.vault)],
    // A bot's own lines; a plain agent and a person have none.
    ["bot", person ? null : v(card.bot)],
    ["belongs_to", person || card.bot.trim() === "" ? null : v(card.belongsTo)],
    ["reach", person || card.bot.trim() === "" ? null : card.reach],
    ["avatar", person ? null : v(card.avatar)],
    // Left as the card says when this card was made without reading it.
    ...(card.avatarDark === undefined && !person ? [] : [["avatar-dark", person ? null : v(card.avatarDark ?? "")] as const]),
  ];
}

/** The logo a bot's card names for this theme: its dark one on a dark screen when it has one, else its `avatar`. */
export function avatarFor(card: Pick<Card, "avatar" | "avatarDark">, scheme: "light" | "dark"): string {
  const dark = card.avatarDark?.trim() ?? "";
  return scheme === "dark" && dark !== "" ? dark : card.avatar;
}

/** One line saying how to reach a holder, for a hover or a menu; "" when the card is empty. */
export function reachLine(card: Card): string {
  const out: string[] = [];
  if (card.kind === "person") {
    if (card.phone !== "") out.push(card.phone);
    if (card.email !== "") out.push(card.email);
  } else {
    if (card.bot !== "") out.push(card.belongsTo === "" ? botLabel(card.bot) : `${card.belongsTo}'s ${botLabel(card.bot)}`);
    if (card.access !== "") out.push(card.access);
    if (card.vault !== "") out.push(`login in the vault: ${card.vault}`);
  }
  return out.join(" · ");
}
