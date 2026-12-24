import type { BotSign } from "./botSign.cjs";

export type MailChangeKind = "message" | "state" | "seen";
/** One changed thread: which, when (milliseconds) and what kind of change. Never any of its words. */
export type MailChange = { chat: string; thread: string; at: number; what: MailChangeKind };
/** How many asks wait, in each section of Asks. */
export type MailAskCounts = { you: number; directs: number; team: number; closed_new?: number };
export type MailClientFrame = { t: "watch" } | { t: "ping" };
export type MailServerFrame =
  | ({ t: "mail" } & MailChange)
  | { t: "asks"; counts: MailAskCounts }
  | { t: "pins" }
  | { t: "bot"; ids: string[]; bot: BotSign }
  | { t: "not_served" }
  | { t: "pong" };

export const MAIL_PROTOCOL: string;
export const MAIL_SOCKET_PATH: string;
export const MAIL_SOCKET_MAX_MS: number;
export const MAIL_CLOSE_REAUTH: number;
export const MAIL_CLOSE_NOT_SERVED: number;
export const MAIL_CHANGES: readonly MailChangeKind[];
export function decodeMailClientFrame(raw: unknown): MailClientFrame | null;
export function decodeMailServerFrame(raw: unknown): MailServerFrame | null;
export function mailWatchFrame(): string;
export function mailPingFrame(): string;
export function mailPongFrame(): string;
export function mailNotServedFrame(): string;
export function mailPinsFrame(): string;
export function mailChangeFrame(change: unknown): string | null;
export function mailAsksFrame(counts: unknown): string | null;
export function mailBotFrame(change: unknown): string | null;
