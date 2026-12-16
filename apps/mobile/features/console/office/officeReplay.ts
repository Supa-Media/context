/**
 * A past day in the office (Dev2, Dec 16, 2026: "add a way to replay previous days"). The org-live read's replay
 * (`POST /@<slug>/files/org-live` with `{from, to}`) hands back the office as it stood at `from` and every event after
 * it, oldest first; `replayAt` folds them forward to any moment, so the scrubber shows the same office the live view
 * would have shown then. Pure, so a test can step through a day.
 *
 * What a replay can and cannot say comes from the read: the chart and the cards are today's (a past holder or a past
 * pause is not kept), and check-ins are kept from Dec 16, 2026, so an older day shows bots by their activity only.
 */
import type { OrgLiveMail, OrgLivePosition, OrgLiveSnapshot, OrgLiveStatus } from "./officeModel";

export interface ReplayBot {
  handle: string;
  position: string | null;
  status: OrgLiveStatus;
  lastCheckAt: number | null;
  lastActivityAt: number | null;
  /** How long without a check-in makes it offline; null for a bot Context runs itself. */
  offlineAfterMs: number | null;
  idleAfterMs: number;
}

export type ReplayEvent =
  | { kind: "mail"; at: number; from: string | null; to: string }
  | { kind: "opened" | "started" | "cleared"; at: number; key: string; position: string | null; handledBy?: string | null }
  | { kind: "checkin" | "activity"; at: number; bot: string };

export interface OrgReplay {
  from: number;
  to: number;
  positions: readonly OrgLivePosition[];
  bots: readonly ReplayBot[];
  events: readonly ReplayEvent[];
  truncated: boolean;
}

/** The office at `t`, from the state at the replay's start and every event up to and including `t`. */
export function replayAt(replay: OrgReplay, t: number): OrgLiveSnapshot {
  const owed = new Map<string, OrgLivePosition["obligations"]>(replay.positions.map((p) => [p.id, { ...p.obligations }]));
  // An obligation seen in the window: where it is owed and whether it is being worked on.
  const keys = new Map<string, { position: string | null; working: boolean }>();
  const bots = new Map<string, ReplayBot>(replay.bots.map((b) => [b.handle, { ...b }]));
  const mail: OrgLiveMail[] = [];
  const shift = (position: string | null, from: "working" | "waiting" | null, to: "working" | "waiting" | null) => {
    if (position === null) return;
    const counts = owed.get(position);
    if (counts === undefined) return;
    if (from !== null && counts[from] > 0) {
      counts[from] -= 1;
      counts.open = Math.max(0, counts.open - 1);
    } else if (from !== null) return;
    if (to !== null) {
      counts[to] += 1;
      counts.open += 1;
    }
  };
  for (const event of replay.events) {
    if (event.at > t) break;
    switch (event.kind) {
      case "mail":
        mail.push({ from: event.from, to: event.to, at: event.at });
        break;
      case "opened":
        keys.set(event.key, { position: event.position, working: false });
        shift(event.position, null, "waiting");
        break;
      case "started": {
        const known = keys.get(event.key);
        if (known?.working) break;
        shift(event.position, "waiting", "working");
        keys.set(event.key, { position: event.position, working: true });
        break;
      }
      case "cleared": {
        const known = keys.get(event.key);
        if (known !== undefined) shift(known.position, known.working ? "working" : "waiting", null);
        else {
          // Open at the start, so counted without its key: take it from waiting, or from working when none wait.
          const counts = event.position === null ? undefined : owed.get(event.position);
          shift(event.position, counts !== undefined && counts.waiting > 0 ? "waiting" : "working", null);
        }
        keys.delete(event.key);
        break;
      }
      case "checkin": {
        const bot = bots.get(event.bot);
        if (bot !== undefined) bot.lastCheckAt = event.at;
        break;
      }
      case "activity": {
        const bot = bots.get(event.bot);
        if (bot !== undefined) bot.lastActivityAt = event.at;
        break;
      }
    }
  }
  const statusOf = new Map<string, OrgLiveStatus>();
  for (const bot of bots.values()) {
    const counts = bot.position === null ? undefined : owed.get(bot.position);
    statusOf.set(bot.handle, botStatusAt(bot, t, counts === undefined ? 0 : counts.working + counts.waiting));
  }
  return {
    at: t,
    positions: replay.positions.map((p) => ({
      ...p,
      holder:
        p.holder === null
          ? null
          : p.holder.kind === "bot" && statusOf.has(p.holder.handle)
            ? { ...p.holder, status: statusOf.get(p.holder.handle)! }
            : p.holder,
      obligations: owed.get(p.id) ?? p.obligations,
    })),
    mail: mail.reverse(),
  };
}

/**
 * A bot's status at `t`, by the read's rules: online after a check-in, offline once `offlineAfterMs` has passed since
 * it, idle when online with nothing owed and no act of its own for `idleAfterMs`. Paused is today's card only, so a
 * paused bot stays paused; a bot never seen stays never until it checks in.
 */
export function botStatusAt(bot: ReplayBot, t: number, owes: number): OrgLiveStatus {
  if (bot.status === "paused") return "paused";
  let status: OrgLiveStatus = bot.status === "idle" ? "online" : bot.status;
  if (bot.lastCheckAt !== null && bot.lastCheckAt <= t) {
    status = bot.offlineAfterMs !== null && t - bot.lastCheckAt >= bot.offlineAfterMs ? "offline" : "online";
  }
  if (status === "online" && owes === 0 && (bot.lastActivityAt === null || t - bot.lastActivityAt >= bot.idleAfterMs)) return "idle";
  return status;
}

/** Local midnight of the day holding `ms`. */
export function dayStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** The window a day asks for: its midnight to the next, or to now when it is today. */
export function dayWindow(day: number, now: number): { from: number; to: number } {
  const next = new Date(day);
  next.setDate(next.getDate() + 1);
  return { from: day, to: Math.min(next.getTime(), now) };
}

/** How far back a replay may go: the read keeps 30 days. */
export const REPLAY_DAYS = 29;

/** The earliest day the picker offers. */
export function firstDay(now: number): number {
  const d = new Date(dayStart(now));
  d.setDate(d.getDate() - REPLAY_DAYS);
  return d.getTime();
}

/** The day `step` days from `day`, kept between the first day offered and today. */
export function stepDay(day: number, step: number, now: number): number {
  const d = new Date(day);
  d.setDate(d.getDate() + step);
  return Math.max(firstDay(now), Math.min(dayStart(now), d.getTime()));
}

/** "Mon, Dec 15", or "Today". */
export function dayWords(day: number, now: number): string {
  if (day === dayStart(now)) return "Today";
  return new Date(day).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/** "2:40 PM". */
export function clockWords(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** How many events fall in each hour of the window, for the timeline's marks. */
export function eventsPerHour(replay: OrgReplay): number[] {
  const hours = Math.max(1, Math.ceil((replay.to - replay.from) / 3_600_000));
  const counts = Array.from({ length: hours }, () => 0);
  for (const event of replay.events) {
    const h = Math.floor((event.at - replay.from) / 3_600_000);
    if (h >= 0 && h < hours) counts[h] += 1;
  }
  return counts;
}
