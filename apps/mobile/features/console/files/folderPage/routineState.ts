/**
 * The gateway's one answer on how the workspace's routines ran (`POST /files/area-routines`, `useAreaRoutineState.ts`),
 * read by name: each routine's runs, and what the same answer says of every bot. Pure: no React, no storage.
 *
 * It is Context's, not Areas': a bot's health, mail counts and scorecard come from it on pages that draw no area
 * (`docs/decisions/app-and-console/areas-apart.md`).
 */

import { DEFAULT_ROUTINE_ZONE } from "@context/shared/src/areaRoutines.cjs";
import { readFeedback, readScorecards, type BotFeedback, type BotScorecard } from "./bots/botScorecard";
import { readObligations, type ObligationWindows } from "./bots/botObligations";

export type Outcome = "sent" | "held" | "no_bot" | "failed";

/** One routine as the workspace object's state says it ran. */
export interface RoutineRunState {
  readonly path: string;
  readonly area: string;
  readonly nextAt: number | null;
  readonly lastAt: number | null;
  readonly outcome: Outcome | null;
  readonly bot: string | null;
  readonly answeredAt: number | null;
  readonly problem: string | null;
}

/** The gateway's answer: every routine's runs and each bot's week in each area. */
export interface RoutineState {
  readonly week: string;
  readonly routines: readonly RoutineRunState[];
  readonly usage: readonly { bot: string; area: string; used: number }[];
  /** When each bot that checks in for its work last did (`orient { check: true }`); empty where none has. */
  readonly checks: readonly { bot: string; at: number }[];
  /**
   * Mail waiting for each bot in notes this reader may read: `count` unreplied, `unread` of them not read by the bot
   * since their newest line (`apps/mcp/src/workspaceStore/botInbox.js` `counts`). Absent from an older gateway.
   */
  readonly inbox?: readonly BotMailCount[];
  /** Each bot's scorecard (`bots/botScorecard.ts`), only where the gateway counts them. */
  readonly scorecards?: readonly BotScorecard[];
  /** The bots' kudos and critiques, only for a person who may change the workspace (`bots/botScorecard.ts`). */
  readonly feedback?: readonly BotFeedback[];
  /** Each bot's obligations over 24h and 7d (`bots/botObligations.ts`), only where the gateway logs them. */
  readonly obligations?: ObligationWindows;
}

export interface BotMailCount {
  readonly bot: string;
  readonly count: number;
  readonly unread: number;
  /** When the oldest item its bot hasn't read arrived; left out with none, or from a gateway that doesn't say. */
  readonly unreadSince?: number;
}

/** What the panel knows of the runs: the answer, still asking, or nothing (no gateway, or it doesn't keep runs). */
export type RoutineStateNow = RoutineState | "loading" | null;

/** Reads the gateway's answer by name; null for anything that isn't a served state. */
export function readRoutineState(body: unknown): RoutineState | null {
  if (!body || typeof body !== "object") return null;
  const fields = body as Record<string, unknown>;
  if (fields.served !== true) return null;
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  const str = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);
  const outcomes: readonly Outcome[] = ["sent", "held", "no_bot", "failed"];
  const routines: RoutineRunState[] = [];
  for (const raw of Array.isArray(fields.routines) ? fields.routines : []) {
    if (!raw || typeof raw !== "object") continue;
    const one = raw as Record<string, unknown>;
    const path = str(one.path);
    if (path === null) continue;
    routines.push({
      path,
      area: str(one.area) ?? "",
      nextAt: num(one.nextAt),
      lastAt: num(one.lastAt),
      outcome: outcomes.includes(one.outcome as Outcome) ? (one.outcome as Outcome) : null,
      bot: str(one.bot),
      answeredAt: num(one.answeredAt),
      problem: str(one.problem)?.slice(0, 500) ?? null,
    });
  }
  const usage: { bot: string; area: string; used: number }[] = [];
  for (const raw of Array.isArray(fields.usage) ? fields.usage : []) {
    if (!raw || typeof raw !== "object") continue;
    const one = raw as Record<string, unknown>;
    const bot = str(one.bot);
    const area = str(one.area);
    const used = num(one.used);
    if (bot !== null && area !== null && used !== null) usage.push({ bot, area, used });
  }
  const checks: { bot: string; at: number }[] = [];
  for (const raw of Array.isArray(fields.checks) ? fields.checks : []) {
    if (!raw || typeof raw !== "object") continue;
    const one = raw as Record<string, unknown>;
    const bot = str(one.bot);
    const at = num(one.at);
    if (bot !== null && at !== null) checks.push({ bot, at });
  }
  const inbox: BotMailCount[] = [];
  for (const raw of Array.isArray(fields.inbox) ? fields.inbox : []) {
    if (!raw || typeof raw !== "object") continue;
    const one = raw as Record<string, unknown>;
    const bot = str(one.bot);
    const count = num(one.count);
    if (bot === null || count === null || count < 0) continue;
    // An older gateway sends no `unread`: then nothing is said about reads.
    const unread = num(one.unread);
    const unreadSince = num(one.unreadSince);
    inbox.push({ bot, count, unread: unread === null ? -1 : Math.min(Math.max(unread, 0), count), ...(unreadSince === null ? {} : { unreadSince }) });
  }
  // No `inbox` at all is a gateway that doesn't count it: nothing is said, rather than "none waiting".
  const scorecards = readScorecards(fields.scorecards);
  const feedback = readFeedback(fields.feedback);
  const obligations = readObligations(fields.obligations);
  return { week: str(fields.week) ?? "", routines, usage, checks, ...(Array.isArray(fields.inbox) ? { inbox } : {}), ...(scorecards === undefined ? {} : { scorecards }), ...(feedback === undefined ? {} : { feedback }), ...(obligations === undefined ? {} : { obligations }) };
}

const ZONE = DEFAULT_ROUTINE_ZONE;

function civil(ms: number): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(ms);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day") };
}

/** Eastern, 12-hour: "today 10:12 am", "tomorrow 9 am", "Mon 10 am", "Nov 1, 4:20 pm". */
export function clockAt(ms: number, now: number): string {
  const time = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit", hour12: true })
    .format(ms)
    .replace(/\u202f|\u00a0/g, " ")
    .replace(":00", "")
    .replace(" AM", " am")
    .replace(" PM", " pm");
  const a = civil(ms);
  const b = civil(now);
  const away = Math.round((Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day)) / 86_400_000);
  if (away === 0) return `today ${time}`;
  if (away === 1) return `tomorrow ${time}`;
  if (away === -1) return `yesterday ${time}`;
  if (Math.abs(away) < 7) return `${new Intl.DateTimeFormat("en-US", { timeZone: ZONE, weekday: "short" }).format(ms)} ${time}`;
  return `${new Intl.DateTimeFormat("en-US", { timeZone: ZONE, month: "short", day: "numeric" }).format(ms)}, ${time}`;
}
