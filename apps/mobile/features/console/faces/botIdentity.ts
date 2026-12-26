/**
 * Which bot a name is, and its picture, for every surface that draws who did something: a comment's author, an
 * activity line, the folder header's faces, the presence pile and a live caret (Seyi, 2026-12-03: "bots aren't
 * commenting as their identity and instead commenting as their models ... i need pictures and names").
 *
 * The gateway signs a bot's comments and activity lines with its own short name ("Billy", "Steve Jobs"), the same
 * identity its mail uses. This holds the workspace's bots for the session, keyed by every word a bot goes by (its
 * card's name, its mail name, its folder), each with the logo its card names, so a surface draws the bot's picture
 * from a name alone. Like `faceStore.ts` it imports nothing from React, Convex or React Native: the editor's comment
 * cards and carets are plain DOM compiled into the phone's editor bundle, which is handed this directory over the
 * bridge (`botFaceMap`, `setBotFaceMap`).
 *
 * A name no bot answers to is not a bot here (a person's `@handle`, an app's name): the surface draws what it drew
 * before. A bot with no logo is drawn as its own character (`botCharacter.ts`), never as the generic robot.
 */

import { type BotLook, characterSrc, dealLooks, inkOf, isTex, lookOf, texSrc } from "./botCharacter";

/** A bot as a surface draws it: its name, and its logo as a `src` once read (null until then, or when its card names none). */
export interface BotIdentity {
  readonly name: string;
  readonly src: string | null;
}

/** What the directory holds for a bot: every word it answers to, and what it is called. */
export interface BotEntry {
  readonly name: string;
  readonly keys: readonly string[];
  readonly src: string | null;
  /** Its card names a logo that is not here yet, so nothing else is drawn for it meanwhile (`botWaiting`). */
  readonly waiting?: boolean;
  /** The character it is drawn as with no logo, its own in this workspace. */
  readonly look: BotLook;
  /** In a web view, the ink the app sent for the screen it is on: a web view is told values, never a scheme. */
  readonly tint?: string;
}

/** How a name is compared: case, spaces, `·` suffixes and punctuation do not tell two bots apart. */
export function botKey(name: string): string {
  return name
    .split("·")[0]!
    .trim()
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

let bots: readonly BotEntry[] = [];
let index = new Map<string, BotEntry>();
let version = 0;
let pending = false;
let scheme: "light" | "dark" = "light";
const listeners = new Set<() => void>();

function announce(): void {
  version += 1;
  for (const listener of listeners) listener();
}

function indexOf(list: readonly BotEntry[]): Map<string, BotEntry> {
  const map = new Map<string, BotEntry>();
  for (const bot of list) for (const key of bot.keys) if (key !== "" && !map.has(key)) map.set(key, bot);
  return map;
}

export function subscribeBots(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function botsVersion(): number {
  return version;
}

/** A bot as its card says it, before its logo is read. */
export interface BotCard {
  readonly name: string;
  readonly keys: readonly string[];
  readonly src?: string | null;
  readonly pictured?: boolean;
  readonly chosen?: { readonly character?: number; readonly color?: number };
  readonly created?: string;
}

/** The workspace's bots, as its cards say; each keeps the logo already read for it, unless its card names none now. */
export function setBots(next: readonly BotCard[]): void {
  const looks = dealLooks(next);
  const held = new Map(bots.map((bot) => [bot.keys[0] ?? bot.name, bot.src] as const));
  bots = next.map((bot, at) => {
    const src = bot.src ?? (bot.pictured === false ? null : held.get(botKey(bot.keys[0] ?? bot.name))) ?? null;
    return { look: looks[at]!, name: bot.name, keys: [...new Set(bot.keys.map(botKey).filter((key) => key !== ""))], src, waiting: src === null && bot.pictured === true };
  });
  index = indexOf(bots);
  announce();
}

/** A bot's logo, once read, or null where it could not be: `key` is any word the bot answers to. */
export function setBotSrc(key: string, src: string | null): void {
  const found = index.get(botKey(key));
  if (found === undefined || (found.src === src && found.waiting !== true)) return;
  const swapped: BotEntry = { ...found, src, waiting: false };
  bots = bots.map((bot) => (bot === found ? swapped : bot));
  index = indexOf(bots);
  announce();
}

/** Whether the workspace's bots are still being read for the first time, so a name found nowhere may yet be one. */
export function setBotsPending(next: boolean): void {
  if (next === pending) return;
  pending = next;
  announce();
}

/**
 * Whether `name`'s picture is still on its way. It is drawn as a plain circle until then: a character drawn first would
 * turn into the picture a second later, one bot with two faces (SUPA-290).
 */
export function botWaiting(name: string): boolean {
  const found = index.get(botKey(name));
  return found === undefined ? pending : found.waiting === true;
}

/** The bot `name` is, or undefined where no bot of this workspace answers to it. */
export function botIdentityFor(name: string | null | undefined): BotIdentity | undefined {
  if (typeof name !== "string" || name.trim() === "") return undefined;
  const found = index.get(botKey(name));
  return found === undefined ? undefined : { name: found.name, src: found.src };
}

/** The character `name` is drawn as: its own in this workspace, else the one its name asks for. */
export function botLookFor(name: string): BotLook {
  return index.get(botKey(name))?.look ?? lookOf(name);
}

/** That character as an image `src`, in the ink for the screen's colours, for what is not drawn by React. */
export function botCharacterSrc(name: string): string {
  if (isTex(name)) return texSrc(scheme);
  const look = botLookFor(name);
  return characterSrc(look, index.get(botKey(name))?.tint ?? inkOf(look, scheme));
}

/** That character in its light ink, for a small tile of `EYE_WHITE` on a colour it did not choose (a caret's flag, the map). */
export function botTileSrc(name: string): string {
  if (isTex(name)) return texSrc("light");
  return characterSrc(botLookFor(name), inkOf(botLookFor(name), "light"));
}

/** Whether the screen is light or dark, for `botCharacterSrc`. */
export function setBotScheme(next: "light" | "dark"): void {
  if (next === scheme) return;
  scheme = next;
  announce();
}

/** Forget everything, for sign-out and for a test. */
export function clearBots(): void {
  bots = [];
  index = new Map();
  pending = false;
  announce();
}

/** The directory as plain data, for a web view: each word a bot answers to, with its name, logo and character. */
export type BotFaceMap = Record<string, { name: string; src: string | null; look?: BotLook; tint?: string }>;

export function botFaceMap(): BotFaceMap {
  const out: BotFaceMap = {};
  for (const [key, bot] of index) out[key] = { name: bot.name, src: bot.src, look: bot.look, tint: inkOf(bot.look, scheme) };
  return out;
}

/** What the web view is told: the same directory, drawn there by `botIdentityFor`. */
export function setBotFaceMap(map: BotFaceMap): void {
  const seen = new Map<string, { name: string; keys: string[]; src: string | null; look: BotLook; tint?: string }>();
  for (const [key, value] of Object.entries(map)) {
    if (typeof value?.name !== "string") continue;
    const id = `${value.name}\n${value.src ?? ""}`;
    const one = seen.get(id) ?? { name: value.name, keys: [], src: typeof value.src === "string" ? value.src : null, look: value.look ?? lookOf(value.name), ...(typeof value.tint === "string" && /^#[0-9A-F]{6}$/i.test(value.tint) ? { tint: value.tint } : {}) };
    one.keys.push(key);
    seen.set(id, one);
  }
  bots = [...seen.values()];
  index = indexOf(bots);
  announce();
}

/**
 * Who an agent's activity is drawn as (Seyi, 2026-12-03: every surface shows a bot's own name and picture, never the app
 * it runs in, never a generic robot or a colour square): the bot its key or its name is in this workspace; a bot the
 * gateway named that this directory has not read yet, by its character; else **unbound**: the person whose grant it is
 * on, by their face with the unbound mark and the words "@seyi (unbound)". An unbound agent is never drawn as the
 * person themselves (Seyi, 2026-12-05: "I'm not an agent"). An older gateway's "@jon's Claude" is @jon, unbound: the
 * app's name is never drawn.
 */
export type AgentShown =
  | { readonly kind: "bot"; readonly bot: BotIdentity }
  | { readonly kind: "unbound"; readonly person: string; readonly name: string };

const POSSESSIVE = /^(@[A-Za-z0-9][A-Za-z0-9_.-]*)['’]s .+$/;
const UNBOUND = " (unbound)";

/** "@seyi (unbound)": the words an agent on a person's grant, bound as no bot it could be shown as, is called by. */
export function unboundName(person: string): string {
  return person.endsWith(UNBOUND) ? person : `${person}${UNBOUND}`;
}

export function agentShown(name: string, bot?: string | null): AgentShown {
  const said = name.trim();
  const found = botIdentityFor(bot) ?? botIdentityFor(said);
  if (found !== undefined) return { kind: "bot", bot: { name: said !== "" && !isAppName(said) ? said : found.name, src: found.src } };
  if (typeof bot === "string" && bot.trim() !== "") return { kind: "bot", bot: { name: said !== "" && !isAppName(said) ? said : bot, src: null } };
  if (said.startsWith("@")) {
    const person = (POSSESSIVE.exec(said)?.[1] ?? said).replace(/ \(unbound\)$/, "");
    return { kind: "unbound", person, name: unboundName(person) };
  }
  return { kind: "bot", bot: { name: shownAgentName(said), src: null } };
}

/**
 * The words an AI app or model is known by ("Claude", "Claude Code", "Cursor", "Codex", "ChatGPT"), which never name who
 * did something (Seyi, 2026-12-05). Older lines and comments were signed with them before the gateway named the bot or
 * the person; such a line is drawn as "An agent". A bot named like an app is still its own name: the directory is asked
 * first.
 */
const APP =
  "(?:claude(?:[\\s._-]*(?:code|desktop|ai|app))?|cursor|grok[\\s._-]*build|codex(?:[\\s._-]*cli)?|chatgpt|openai|vs[\\s._-]*code|visual studio(?: code)?|(?:github[\\s._-]*)?copilot|gemini(?:[\\s._-]*cli)?|windsurf|zed|cline|goose|perplexity|notion(?: ai)?)";
/** An app's name alone, or somebody's ("Seyi's Claude", "@jon's agent"). */
const APP_NAME = new RegExp(`^(?:${APP}|an ai|.+['’]s (?:${APP}|agent|ai tool))$`, "i");

export function isAppName(name: string | null | undefined): boolean {
  return typeof name === "string" && APP_NAME.test(name.trim());
}

/** A name an agent no bot or person answers to is drawn by: its own, unless it is an app's, which is "An agent". */
export function shownAgentName(name: string): string {
  const said = name.trim();
  if (said === "" || !isAppName(said)) return said === "" ? "An agent" : said;
  // An older "@jon's Claude" is @jon's own connection.
  return POSSESSIVE.exec(said)?.[1] ?? "An agent";
}

/** The words an agent is called by beside its face: the bot's name, or "@seyi (unbound)", never the app's. */
export function agentShownName(name: string, bot?: string | null): string {
  const shown = agentShown(name, bot);
  return shown.kind === "unbound" ? shown.name : shown.bot.name;
}
