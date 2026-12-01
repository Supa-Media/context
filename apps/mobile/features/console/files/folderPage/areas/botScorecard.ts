/**
 * A bot's scorecard as the gateway counts it (`apps/mcp/src/workspaceStore/botScorecard.js`), from projects/bot-scorecard
 * (Seyi, 2026-12-01): how much it is asked, how often and how fast it answers, and what is still open, at 24 hours,
 * 7 days and 30 days. No combined score: each number stands on its own ("Keep workload, responsiveness, and peer
 * feedback separate"). A request is a line to one named bot (Billy, Product, 2026-12-01); notes to everyone and
 * routines are shown beside it and never scored.
 */

export interface ScorecardWindow {
  readonly days: number;
  readonly requests: number;
  readonly answers: number;
  readonly requestsPerDay: number;
  readonly answersPerDay: number;
  readonly answered: number;
  readonly closed: number;
  readonly waiting: number;
  readonly averageMs: number | null;
  readonly medianMs: number | null;
  readonly p90Ms: number | null;
  readonly notes: number;
  readonly routines: number;
}

export interface BotScorecard {
  readonly bot: string;
  readonly open: number;
  readonly oldestAt: number | null;
  readonly windows: readonly ScorecardWindow[];
  readonly days: readonly { day: string; requests: number; answers: number }[];
}

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);
const time = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

/** The gateway's `scorecards`, each field checked; undefined where it sent none (an older gateway). */
export function readScorecards(raw: unknown): BotScorecard[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cards: BotScorecard[] = [];
  for (const each of raw) {
    if (!each || typeof each !== "object") continue;
    const one = each as Record<string, unknown>;
    if (typeof one.bot !== "string" || one.bot === "") continue;
    const windows: ScorecardWindow[] = [];
    for (const rawWindow of Array.isArray(one.windows) ? one.windows : []) {
      if (!rawWindow || typeof rawWindow !== "object") continue;
      const w = rawWindow as Record<string, unknown>;
      if (!(typeof w.days === "number" && w.days > 0)) continue;
      windows.push({
        days: w.days,
        requests: count(w.requests),
        answers: count(w.answers),
        requestsPerDay: count(w.requestsPerDay),
        answersPerDay: count(w.answersPerDay),
        answered: count(w.answered),
        closed: count(w.closed),
        waiting: count(w.waiting),
        averageMs: time(w.averageMs),
        medianMs: time(w.medianMs),
        p90Ms: time(w.p90Ms),
        notes: count(w.notes),
        routines: count(w.routines),
      });
    }
    const days: { day: string; requests: number; answers: number }[] = [];
    for (const rawDay of Array.isArray(one.days) ? one.days : []) {
      if (!rawDay || typeof rawDay !== "object") continue;
      const d = rawDay as Record<string, unknown>;
      if (typeof d.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.day)) days.push({ day: d.day, requests: count(d.requests), answers: count(d.answers) });
    }
    cards.push({ bot: one.bot, open: count(one.open), oldestAt: time(one.oldestAt), windows, days });
  }
  return cards;
}

/** A span as one short word: "under 1m", "12m", "3h", "2d". */
export function spanWords(ms: number | null): string {
  if (ms === null) return "–";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "under 1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

/** The panel's three periods (Dev, 2026-12-01: "give it a day week month button, and start on day"). */
export type ScorecardPeriod = "day" | "week" | "month";
export const SCORECARD_PERIODS: readonly { id: ScorecardPeriod; label: string; days: number }[] = [
  { id: "day", label: "Day", days: 1 },
  { id: "week", label: "Week", days: 7 },
  { id: "month", label: "Month", days: 30 },
];
const PERIOD_WORDS: Record<ScorecardPeriod, string> = { day: "today", week: "this week", month: "this month" };
const daysOf = (period: ScorecardPeriod) => SCORECARD_PERIODS.find((each) => each.id === period)?.days ?? 1;

/** The card's window for `period`, or undefined where the gateway sent none for it. */
export const windowOf = (card: BotScorecard, period: ScorecardPeriod) => card.windows.find((each) => each.days === daysOf(period));

/**
 * The panel's lead (Dev picked option D, 2026-12-01): one number, its typical (median) time to answer, and one line
 * under it, "4 of 4 answered today · 3 waiting". Never a combined score.
 */
export function headline(card: BotScorecard, period: ScorecardPeriod): { typical: string; line: string } {
  const w = windowOf(card, period);
  const waiting = card.open > 0 ? ` · ${card.open} waiting` : "";
  if (w === undefined || w.requests === 0) return { typical: "–", line: `No asks ${PERIOD_WORDS[period]}${waiting}` };
  return { typical: spanWords(w.medianMs), line: `${w.answered} of ${w.requests} answered ${PERIOD_WORDS[period]}${waiting}` };
}

/** The numbers behind "Show all numbers", for `period`: label then value. */
export function detailRows(card: BotScorecard, period: ScorecardPeriod, now: number): { label: string; value: string }[] {
  const w = windowOf(card, period);
  if (w === undefined) return [];
  const per = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
  return [
    { label: "Asks a day", value: per(w.requestsPerDay) },
    { label: "Average reply", value: spanWords(w.averageMs) },
    { label: "Slowest 1 in 10", value: spanWords(w.p90Ms) },
    { label: "Closed without reply", value: String(w.closed) },
    { label: "Oldest waiting", value: card.open === 0 || card.oldestAt === null ? "–" : spanWords(Math.max(0, now - card.oldestAt)) },
    { label: "Notes and routines (not scored)", value: String(w.notes + w.routines) },
  ];
}

/**
 * A kudos or critique one bot gave another (`apps/mcp/src/workspaceStore/botFeedback.js`). The gateway sends these
 * only to a person who may change the workspace, in the app; no bot reads them.
 */
export interface BotFeedback {
  readonly giver: string;
  readonly recipient: string;
  readonly day: string;
  readonly kind: "kudos" | "critique";
  readonly reason: string;
  readonly evidence: string;
  readonly link: string | null;
  readonly at: number;
}

/** The gateway's `feedback`, each field checked; undefined where it sent none (a reader, or an older gateway). */
export function readFeedback(raw: unknown): BotFeedback[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: BotFeedback[] = [];
  for (const each of raw) {
    if (!each || typeof each !== "object") continue;
    const one = each as Record<string, unknown>;
    const text = (value: unknown, max: number) => (typeof value === "string" && value !== "" ? value.slice(0, max) : null);
    const giver = text(one.giver, 80);
    const recipient = text(one.recipient, 80);
    const reason = text(one.reason, 280);
    const evidence = text(one.evidence, 512);
    const day = text(one.day, 10);
    if (giver === null || recipient === null || reason === null || evidence === null || day === null) continue;
    if (one.kind !== "kudos" && one.kind !== "critique") continue;
    const link = text(one.link, 512);
    out.push({ giver, recipient, day, kind: one.kind, reason, evidence, link: link !== null && /^https:\/\//.test(link) ? link : null, at: typeof one.at === "number" && Number.isFinite(one.at) ? one.at : 0 });
  }
  return out;
}

/** What other bots gave in `period`, newest first. */
export function feedbackIn(items: readonly BotFeedback[], period: ScorecardPeriod, now: number): BotFeedback[] {
  const from = now - daysOf(period) * 24 * 60 * 60 * 1000;
  return items.filter((each) => each.at >= from).sort((a, b) => b.at - a.at);
}

/** Two separate counts, never a score: `{kudos, critiques}`. */
export function feedbackCounts(items: readonly BotFeedback[]): { kudos: number; critiques: number } {
  const kudos = items.filter((each) => each.kind === "kudos").length;
  return { kudos, critiques: items.length - kudos };
}
