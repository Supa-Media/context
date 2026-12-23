import { BOT_INKS, darkColors, EYE_WHITE, lightColors, PUPIL } from "../../design/tokens/colors";

export { EYE_WHITE, PUPIL };
import { BOT_CHARACTERS, type CharacterShape } from "./botCharacterShapes";
import { nameHash } from "./defaultFace";

/**
 * Which character and ink a bot with no picture of its own is drawn as (Seyi, 2026-12-22): both come from its name, so
 * they look random and never change. Within a workspace no two bots share a character while there are enough to go
 * round (`dealLooks`). React-free, like `defaultFace.ts`.
 */

/** Indexes into `BOT_CHARACTERS` and `BOT_INKS`. */
export interface BotLook {
  readonly character: number;
  readonly ink: number;
}

/** The look a name asks for on its own, before anyone else is considered. */
export function lookOf(name: string): BotLook {
  const key = name.trim().replace(/^@+/, "").toLowerCase();
  return { character: nameHash(`${key}|character`) % BOT_CHARACTERS.length, ink: nameHash(`${key}|ink`) % BOT_INKS.length };
}

export interface Dealt {
  readonly name: string;
  /** Its card names a picture, so its character is only drawn until that is read: it chooses last. */
  readonly pictured?: boolean;
  /** What its card's `character:` line picks: taken as said, before anyone else chooses. */
  readonly chosen?: { readonly character?: number; readonly color?: number };
  /** When its card was made, where the card says: an older bot chooses first, so a new one never takes its character. */
  readonly created?: string;
}

/** Every bot's look, in the order given. A bot whose character is taken gets the next free one; one a card picked is that bot's, whoever else has it. */
export function dealLooks(bots: readonly Dealt[]): BotLook[] {
  const order = bots.map((bot, at) => ({ bot, at })).sort((a, b) => Number(b.bot.chosen?.character !== undefined) - Number(a.bot.chosen?.character !== undefined) || Number(a.bot.pictured ?? false) - Number(b.bot.pictured ?? false) || compare(a.bot.created || "9999", b.bot.created || "9999") || compare(a.bot.name, b.bot.name));
  const looks: BotLook[] = new Array(bots.length);
  let taken = new Set<number>();
  for (const { bot, at } of order) {
    if (taken.size === BOT_CHARACTERS.length) taken = new Set();
    const look = lookOf(bot.name);
    const ink = bot.chosen?.color ?? look.ink;
    if (bot.chosen?.character !== undefined) {
      taken.add(bot.chosen.character);
      looks[at] = { character: bot.chosen.character, ink };
      continue;
    }
    let character = look.character;
    while (taken.has(character)) character = (character + 1) % BOT_CHARACTERS.length;
    taken.add(character);
    looks[at] = { character, ink };
  }
  return looks;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);


export function shapeOf(look: BotLook): CharacterShape {
  return BOT_CHARACTERS[look.character] ?? BOT_CHARACTERS[0]!;
}

export function inkOf(look: BotLook, scheme: "light" | "dark"): string {
  return (BOT_INKS[look.ink] ?? BOT_INKS[0]!)[scheme === "dark" ? 1 : 0];
}

/** Tex's #, in a 1 by 1 box, drawn as strokes (`TexFace.tsx`). */
export const TEX_MARK = "M.4 .12L.3 .88M.7 .12L.6 .88M.14 .36h.74M.1 .66h.74";

/** Whether a name is Tex, which is its own # and never one of the characters. */
export function isTex(name: string): boolean {
  return name.trim().toLowerCase() === "tex";
}

/** Tex's face as an image `src`. */
export function texSrc(scheme: "light" | "dark"): string {
  const { emptyMark, switchKnob } = scheme === "dark" ? darkColors : lightColors;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><circle cx="100" cy="100" r="100" fill="${emptyMark}"/><path transform="translate(52 52) scale(96)" d="${TEX_MARK}" fill="none" stroke="${switchKnob}" stroke-width=".13" stroke-linecap="round"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** The character as an image `src`, for the editor's DOM and the map's canvas. Drawn from our own data, never a name. */
export function characterSrc(look: BotLook, ink: string): string {
  const { body, eyes } = shapeOf(look);
  const drawn = eyes
    .map(([x, y, rx, ry, px, py, r]) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${EYE_WHITE}"/><circle cx="${px}" cy="${py}" r="${r}" fill="${PUPIL}"/>`)
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><path d="${body}" fill="${ink}" fill-rule="evenodd"/>${drawn}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
