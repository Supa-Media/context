/** Types for `areaBots.cjs`; see that file for the reasons. */

/** An app `botApps.cjs` knows. A card's `bot:` may also be an open type of its own words. */
export type BotKind = "grok" | "poke" | "muse" | "instinct" | "hermes" | "claude" | "antigravity";
export type ReachKind = "webhook" | "mail";
export type ModeName = "Visionary" | "Manager" | "Doer";

export declare const BOT_KINDS: readonly BotKind[];
export declare const REACH_KINDS: readonly ReachKind[];
export declare const MODE_MEANINGS: Readonly<Record<ModeName, string>>;
export declare const MODE_ORDER: readonly ModeName[];
export declare function botLabel(kind: unknown): string;
export declare function mailJoinName(bot: unknown): string;
export declare function botKind(raw: unknown): string;
export declare function reachKind(raw: unknown, kind?: unknown): ReachKind;
/** "direct" for a webhook that is the bot's own chat (Poke): no relay routine and no timer. */
export declare function textReach(raw: unknown, kind?: unknown): ReachKind | "direct";
export declare function knownModes(modes: unknown): ModeName[];
export declare function modeLines(modes: unknown, ownerWord?: string): string[];
export declare function areaPrompt(input: {
  bot: string;
  kind?: string;
  whose?: string;
  workspace?: string;
  area: string;
  title?: string;
  modes?: readonly string[];
  reach?: ReachKind;
  /** The bot's card, `areas/people/pipeline.md`: the prompt then has it put its logo there. */
  card?: string;
  /** The area's person owner, when the bot is the area's delegate rather than its owner. */
  actsFor?: string;
}): string;
export declare function delegatePrompt(input: { bot: string; kind?: string; whose?: string; workspace?: string; card?: string; reach?: ReachKind | string | null }): string;
/** What every bot keeps in memory, the same whatever areas it holds; a check-in bot's keeps its 15-minute check-in. */
export declare function botMemory(input: { bot: string; kind?: string; whose?: string; workspace?: string; reach?: ReachKind | string | null }): string;

export interface OwnedArea {
  folder: string;
  title?: string;
  modes?: readonly string[];
  /** The area's person owner, when the bot is its delegate. */
  actsFor?: string;
}
export declare function areasPrompt(input: { bot: string; kind?: string; whose?: string; workspace?: string; areas: readonly OwnedArea[]; reach?: ReachKind }): string;
export declare function setupPrompt(input: {
  bot: string;
  kind?: string;
  whose?: string;
  workspace?: string;
  /** No longer read: the prompt names no area. */
  areas?: readonly OwnedArea[];
  reach?: ReachKind | string | null;
  /** The bot's card, when it has no logo yet: it is told to put its own there. */
  card?: string;
  /** The MCP address, https://mcp.context.lc/mcp by default. */
  endpoint?: string;
}): string;
