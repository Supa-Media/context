/** Types for `botDoor.cjs`; see that file. */

import type { EngineChoice } from "./engineChoice.cjs";
import type { WorkThread } from "./workList.cjs";

export type BotWorkOp = "list" | "stop" | "restart" | "answer" | "approve";
export type BotWorkWhy = "no such thread" | "not possible now" | "busy";

export interface BotSettings {
  bot: string | null;
  /** The card note's id, which a rename keeps; null when it could not be read. */
  botId: string | null;
  name: string | null;
  owner: string | null;
  path: string | null;
  system: "runner" | "tex" | null;
  choice: EngineChoice | null;
  onlyMine: boolean;
  problems: string[];
  environment: string | null;
  paused: boolean;
  /** The Claude model the card has it think with on our own models, such as `claude-opus-5-6`; null for a person's lines. */
  model: string | null;
  /** How many threads its card lets it run at once (`helper_limit:`, 6 when it names none); null for a person's lines. */
  helperLimit: number | null;
}
export interface BotRunGrant {
  accessToken: string;
  expiresAt: number | null;
  /** The token's SHA-256, which names it to `end` and opens nothing. */
  grant: string;
  workspaceId: string;
}
export interface BotWorkAsk {
  op: BotWorkOp;
  workspaceId: string;
  botId: string;
  bot: string;
  owner: string;
  person: string;
  id?: string;
  text?: string;
}
export type BotWorkAnswer = { ok: true; list: { threads: WorkThread[] } } | { ok: false; why: BotWorkWhy };

/** Which day's limit is reached: the person's own allowance, or the bot card's `daily_limit`. */
export type BotLimit = "daily_cap" | "bot_limit";
/** A bot's start refused because one of them is. */
export interface BotOverLimitStart {
  allowed: false;
  reason: BotLimit;
  until: number;
}
/** The `structuredContent` of a bot's round refused for the same reason. */
export interface BotOverLimitRound {
  refused: BotLimit;
  until: number;
}

export declare const BOT_ACTION: "tex_bot";
export declare const BOT_ACTION_OPS: readonly ("settings" | "grant" | "end" | "runners")[];
export declare const MAX_ENDED_GRANTS: number;
export declare const BOT_WORK_METHOD: "botWork";
export declare const BOT_WORK_OPS: readonly BotWorkOp[];
export declare const BOT_WORK_WHYS: readonly BotWorkWhy[];
export declare const MAX_WORK_TEXT: number;
export declare const BOT_FORGET_METHOD: "botForget";
export declare const BOT_OVER_LIMIT: "daily_cap";
export declare const BOT_OVER_OWN_LIMIT: "bot_limit";
