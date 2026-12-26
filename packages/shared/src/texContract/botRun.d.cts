/** Types for `botRun.cjs`; see that file. */

export interface BotRunMessage {
  type: string;
  /** A person's line, an interrupt, or a comment that tags the bot. */
  urgent: boolean;
  note?: string;
  area?: string;
  from?: string;
  thread?: string;
  topic?: string;
  form?: string;
  /** The line itself, only when the bot may read the note it is in. */
  text?: string;
  /** On a timed wake (`type: "work"`), the open rows it is for. */
  plan?: Record<string, { count: number; rows: Record<string, unknown>[] }>;
  /** The messages that waited with this one: what each is and where, with no words. At most twenty. */
  others?: Pick<BotRunMessage, "type" | "note" | "area" | "from" | "thread" | "topic" | "form">[];
}
export interface BotRunSession {
  workspaceId: string;
  actorUserId: string | null;
  actorClientId: string;
  grantId: string | null;
  scopes: string[];
  who: string;
}
export interface BotRunCall {
  /** Held in memory for the turn, never stored. */
  grantToken: string;
  grants: string[];
  expiresAt: number | null;
  /** The bot's mail name. */
  bot: string;
  session: BotRunSession;
  message: BotRunMessage;
}
/** The person's own daily cap, or the limit on the bot's card. */
export type BotLimit = "daily_cap" | "bot_limit";
export interface BotRunAnswer {
  taken: boolean;
  keeps: boolean;
  why: string | null;
  /** With `why: "daily_limit"`: which limit it was. */
  limit?: BotLimit;
  /** With `why: "daily_limit"`: when the message may be told again, in milliseconds since 1970. */
  until?: number;
}
export interface BotHelperCall {
  op: "started" | "settled";
  helper: string;
}
export interface BotWakeCall {
  workspaceId: string;
  /** The note id of the bot's card. */
  botId: string;
  helper: string;
  /** SHA-256 hex of the grant the helper was started on. */
  run: string;
}
export interface BotWakeAnswer {
  grant: { accessToken: string; expiresAt: number | null; grant: string; workspaceId: string; bot: string; session: BotRunSession } | null;
}
export interface BotLostCall {
  workspaceId: string;
  /** The note id of the bot's card. */
  botId: string;
  /** Each lost turn: its grant's SHA-256 hex, and whether it had asked a tool that can change something. `limit` and
   * `until` (milliseconds since 1970) only when a day's limit stopped it. */
  lost: { run: string; acted: boolean; limit?: BotLimit; until?: number }[];
}

export const BOT_LOST_PATH: "/tex-mcp/bot-lost";
export const MAX_LOST: number;
export const BOT_WAKE_PATH: "/tex-mcp/bot-wake";
export const BOT_HELPER_ACTION: "tex_bot_helper";
export const BOT_HELPER_TTL_MS: number;
export const BOT_LIMITS: readonly BotLimit[];
export const TODAYS_PATH: readonly string[];
export function readBotRunAnswer(value: unknown): BotRunAnswer;
/** `TexRoutines.botStatus`'s answer; null for one that can't be read. */
export function readBotStatus(value: unknown): "idle" | "running" | null;
export function readHelperCall(value: unknown): BotHelperCall | null;
export function readWakeCall(value: unknown): BotWakeCall | null;
export function readLostCall(value: unknown): BotLostCall | null;
