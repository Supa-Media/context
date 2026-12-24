/**
 * A bot's obligations as the gateway's obligation log counts them (`apps/mcp/src/workspaceStore/obligationLog.js`,
 * SUPA-255; Seyi, 2026-12-18: "we need to tell who's more overloaded than who, and which bots might need to have their
 * environment fixed, and which bots need their work split up"): over the last 24 hours and 7 days, how many were
 * opened, fulfilled, cleared, reassigned and dropped stale, how many are still open and for how long, how fast it
 * fulfils them, and the stall flags. Flags are hints for whoever judges the bots; nothing is reassigned by them. Agents
 * read the same with `orient { about: "obligations" }`.
 */

export const OBLIGATION_FLAGS = ["stalled", "silent", "overloaded", "split"] as const;
export type ObligationFlag = (typeof OBLIGATION_FLAGS)[number];

export interface BotObligations {
  readonly bot: string;
  readonly opened: number;
  readonly fulfilled: number;
  readonly cleared: number;
  readonly reassigned: number;
  readonly stale: number;
  readonly open: number;
  readonly oldestOpenMs: number | null;
  readonly medianMs: number | null;
  readonly p95Ms: number | null;
  readonly flags: readonly ObligationFlag[];
}

/** The two windows the gateway sends. */
export interface ObligationWindows {
  readonly day: readonly BotObligations[];
  readonly week: readonly BotObligations[];
}

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
const time = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

function readWindow(raw: unknown): BotObligations[] {
  const rows: BotObligations[] = [];
  for (const each of Array.isArray(raw) ? raw : []) {
    if (!each || typeof each !== "object") continue;
    const one = each as Record<string, unknown>;
    if (typeof one.bot !== "string" || one.bot === "") continue;
    rows.push({
      bot: one.bot,
      opened: count(one.opened),
      fulfilled: count(one.fulfilled),
      cleared: count(one.cleared),
      reassigned: count(one.reassigned),
      stale: count(one.stale),
      open: count(one.open_backlog),
      oldestOpenMs: time(one.oldest_open_ms),
      medianMs: time(one.median_ms),
      p95Ms: time(one.p95_ms),
      flags: (Array.isArray(one.flags) ? one.flags : []).filter((flag): flag is ObligationFlag => (OBLIGATION_FLAGS as readonly unknown[]).includes(flag)),
    });
  }
  return rows;
}

/** The gateway's `obligations` (`{"24h": [...], "7d": [...]}`), each field checked; undefined where it sent none. */
export function readObligations(raw: unknown): ObligationWindows | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const one = raw as Record<string, unknown>;
  if (!Array.isArray(one["24h"]) && !Array.isArray(one["7d"])) return undefined;
  return { day: readWindow(one["24h"]), week: readWindow(one["7d"]) };
}

/** Minutes, hours or days, short; a dash for none. */
export function spanWords(ms: number | null): string {
  if (ms === null) return "–";
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${minutes}m`;
  const hours = ms / 3600000;
  if (hours < 48) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

/** What each flag means, in a line a person reads. */
export const FLAG_WORDS: Record<ObligationFlag, string> = {
  stalled: "Stalled: something has been open over a day",
  silent: "Silent: open work, nothing fulfilled (check its environment)",
  overloaded: "Overloaded: backlog over twice the bots' median, or time to fulfil over an hour and twice theirs",
  split: "Split: overloaded all week while still fulfilling (split its work)",
};

/** The label and value rows the panel shows for one bot in one window. */
export function obligationRows(entry: BotObligations): { label: string; value: string }[] {
  return [
    { label: "Fulfilled", value: String(entry.fulfilled) },
    { label: "Opened", value: String(entry.opened) },
    { label: "Still open", value: entry.open === 0 ? "0" : `${entry.open} (oldest ${spanWords(entry.oldestOpenMs)})` },
    { label: "Time to fulfil", value: entry.medianMs === null ? "–" : `${spanWords(entry.medianMs)} typical · ${spanWords(entry.p95Ms)} p95` },
    { label: "Cleared · handed on · stale", value: `${entry.cleared} · ${entry.reassigned} · ${entry.stale}` },
  ];
}

/** One bot's entry in one window, matched by `same` (the page's name folding); undefined for none. */
export function obligationsOf(windows: ObligationWindows | undefined, period: "day" | "week", same: (name: string) => boolean): BotObligations | undefined {
  return windows?.[period].find((each) => same(each.bot));
}
