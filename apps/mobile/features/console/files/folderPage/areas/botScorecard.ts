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

/** The window's label: "24h", "7d", "30d". */
export const windowLabel = (days: number) => (days === 1 ? "24h" : `${days}d`);

/** What is open now: "3 open · oldest 2h", or "No requests open". */
export function openWords(card: BotScorecard, now: number): string {
  if (card.open === 0 || card.oldestAt === null) return "No requests open";
  return `${card.open} open · oldest ${spanWords(Math.max(0, now - card.oldestAt))}`;
}

/** The rows the panel's table shows, label then one cell per window. */
export function scorecardRows(card: BotScorecard): { label: string; cells: string[] }[] {
  const w = card.windows;
  const per = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
  return [
    { label: "Requests a day", cells: w.map((each) => per(each.requestsPerDay)) },
    { label: "Answers a day", cells: w.map((each) => per(each.answersPerDay)) },
    { label: "Answered", cells: w.map((each) => (each.requests === 0 ? "–" : `${each.answered} of ${each.requests}`)) },
    { label: "Closed, no reply", cells: w.map((each) => String(each.closed)) },
    { label: "Median time", cells: w.map((each) => spanWords(each.medianMs)) },
    { label: "Average time", cells: w.map((each) => spanWords(each.averageMs)) },
    { label: "p90 time", cells: w.map((each) => spanWords(each.p90Ms)) },
    { label: "Not scored", cells: w.map((each) => `${each.notes + each.routines}`) },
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

/** "3 kudos · 1 critique", or "None in 30 days". */
export function feedbackWords(items: readonly BotFeedback[]): string {
  const kudos = items.filter((each) => each.kind === "kudos").length;
  const critiques = items.length - kudos;
  if (items.length === 0) return "None in 30 days";
  return [kudos > 0 ? `${kudos} kudos` : null, critiques > 0 ? `${critiques} ${critiques === 1 ? "critique" : "critiques"}` : null].filter(Boolean).join(" · ");
}
