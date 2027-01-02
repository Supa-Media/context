/**
 * A bot's helpers: the sessions it starts for deep work (Claude Code headless, `claude -p`), each a sub-agent of its
 * bot. Read from the notes the page already holds, one note per helper at `bots/<bot>/helpers/<date>-<slug>.md`, whose
 * front matter says what the row draws. Nothing here is a store of its own.
 *
 *   kind: helper                       (or a helper_id: line, as the gateway writes it)
 *   helper: Claude                     who the helper is (its app's name)
 *   task: Fix the reading-list search miss
 *   status: working | waiting | done | stopped
 *   started: 2026-11-27T18:58:00Z
 *   ended: 2026-11-27T16:20:00Z        when done or stopped
 *   ends: 2026-11-28T03:06:00Z         when its time runs out; past it, a live one reads stopped
 *   progress: Opened PR, CI running
 *   usage: 2                           percent of the bot's week, when it said
 *   mail: claude-via-grok-bot-a3f1     the mail name it signs with, so a person's line can be addressed to it
 *   harness: claude-code               a managed run's helper: the app it runs in (SUPA-273)
 *   seen: 2026-12-23T12:00:00Z         the newest message its live hook handed it, or none (Claude Code only)
 *
 * A helper is shown as its bot, "Grok Bot", never as the app it runs in ("Claude via Grok Bot"; Seyi, 2026-12-05):
 * `helperName`. Its task line says which helper a row is.
 */

import type { ListNote } from "@context/bots/host/folder";

export type HelperStatus = "working" | "waiting" | "done" | "stopped";

export interface Helper {
  readonly path: string;
  /** "Claude". */
  readonly helper: string;
  /** Its bot's name, "Grok Bot": the name it is shown by. */
  readonly name: string;
  readonly task: string;
  readonly status: HelperStatus;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  /** Its last progress line, or null. */
  readonly progress: string | null;
  /** Percent of the bot's week, or null when it said none. */
  readonly usage: number | null;
  /** The mail name it signs with (`claude-via-grok-bot-a3f1`), or null when its note doesn't say. */
  readonly mail: string | null;
  /**
   * Whether a message reaches it while it works (SUPA-273): a managed Claude Code helper's hook hands it new mail at
   * its next step; a managed Codex or Antigravity helper reads it only after it finishes, when its bot wakes. Absent
   * for a `start_helper` helper, which checks its note's mail itself.
   */
  readonly live?: boolean;
  /** When the newest message it was handed was written (`seen:`), or null. */
  readonly seenAt?: number | null;
}

/** "Grok Bot": the one way a helper is named, anywhere it shows, its bot's own name (Seyi, 2026-12-05). */
export const helperName = (_helper: string, bot: string) => bot;

/** "Claude via Grok Bot" → { helper: "Claude", bot: "Grok Bot" }; null for any other name. */
export function splitHelperName(name: string): { helper: string; bot: string } | null {
  const match = /^(.+?) via (.+)$/.exec(name.trim());
  return match === null ? null : { helper: match[1]!, bot: match[2]! };
}

const STATUSES: readonly HelperStatus[] = ["working", "waiting", "done", "stopped"];
const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
const time = (value: unknown) => {
  const at = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(at) ? null : at;
};

/** The helpers in the folder beside its card, `bots/<bot>/helpers/`, live first (newest first), then ended (newest first). */
export function helpersOf(bot: { name: string; card: { path: string } }, notes: readonly ListNote[], now: number = Date.now()): Helper[] {
  // Beside its card, wherever the card is (`bots/<bot>/about.md` → `bots/<bot>/helpers/`).
  const folder = `${bot.card.path.slice(0, bot.card.path.lastIndexOf("/") + 1)}helpers/`;
  const helpers: Helper[] = [];
  for (const note of notes) {
    if (!note.path.startsWith(folder) || note.path.slice(folder.length).includes("/")) continue;
    const p = note.properties as Record<string, unknown>;
    if (p.kind !== "helper" && typeof p.helper_id !== "string") continue;
    const said = STATUSES.includes(p.status as HelperStatus) ? (p.status as HelperStatus) : "working";
    // A helper whose time ran out without ending itself still says working; its `ends:` says it stopped then.
    const ends = time(p.ends);
    const lapsed = (said === "working" || said === "waiting") && ends !== null && ends <= now;
    const status: HelperStatus = lapsed ? "stopped" : said;
    const helper = text(p.helper) ?? "Helper";
    const usage = typeof p.usage === "number" ? p.usage : Number.parseFloat(String(p.usage ?? ""));
    helpers.push({
      path: note.path,
      helper,
      name: helperName(helper, bot.name),
      task: text(p.task) ?? note.heading ?? "A task",
      status,
      startedAt: time(p.started),
      endedAt: time(p.ended) ?? (lapsed ? ends : null),
      progress: text(p.progress),
      usage: Number.isFinite(usage) ? usage : null,
      mail: text(p.mail),
      ...(typeof p.harness === "string" ? { live: p.harness === "claude-code" } : {}),
      seenAt: time(p.seen),
    });
  }
  const live = (each: Helper) => each.status === "working" || each.status === "waiting";
  const at = (each: Helper) => (live(each) ? each.startedAt : each.endedAt) ?? 0;
  return helpers.sort((a, b) => Number(live(b)) - Number(live(a)) || at(b) - at(a));
}

export const isLive = (helper: Helper) => helper.status === "working" || helper.status === "waiting";

/** "14 min", "1 h 20 min": how long a live helper has been at it. */
export function sinceWords(from: number | null, now: number): string {
  if (from === null) return "";
  const minutes = Math.max(1, Math.round((now - from) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
}

/** "11:20 AM". */
export function clock(at: number): string {
  const date = new Date(at);
  const hours = date.getHours();
  const minutes = date.getMinutes();
  return `${hours % 12 === 0 ? 12 : hours % 12}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
}

/** The status as the row says it: "Working · 14 min", "Waiting on an answer · 3 min", "Done 11:20 AM". */
export function statusWords(helper: Helper, now: number): string {
  if (helper.status === "working") return `Working · ${sinceWords(helper.startedAt, now)}`;
  if (helper.status === "waiting") return `Waiting on an answer · ${sinceWords(helper.startedAt, now)}`;
  const word = helper.status === "done" ? "Done" : "Stopped";
  return helper.endedAt === null ? word : `${word} ${clock(helper.endedAt)}`;
}

/** "2 helpers working", "1 helper working, 1 waiting"; null when none is live (the Bots page says nothing). */
export function liveLine(helpers: readonly Helper[]): string | null {
  const working = helpers.filter((each) => each.status === "working").length;
  const waiting = helpers.filter((each) => each.status === "waiting").length;
  if (working + waiting === 0) return null;
  if (waiting === 0) return `${working} helper${working === 1 ? "" : "s"} working`;
  if (working === 0) return `${waiting} helper${waiting === 1 ? "" : "s"} waiting on an answer`;
  return `${working} helper${working === 1 ? "" : "s"} working, ${waiting} waiting`;
}

/** "1 done earlier today", "2 ended earlier today": the folded line under the live rows. */
export function endedLine(ended: readonly Helper[], now: number): string {
  const allDone = ended.every((each) => each.status === "done");
  const allStopped = ended.every((each) => each.status === "stopped");
  const word = allDone ? "done" : allStopped ? "stopped" : "ended";
  const today = ended.every((each) => each.endedAt !== null && new Date(each.endedAt).toDateString() === new Date(now).toDateString());
  return `${ended.length} ${word} ${today ? "earlier today" : "this week"}`;
}

/** One step of a helper's Progress list, as its note keeps it (`- [x] Opened the PR`). */
export interface HelperStep {
  readonly text: string;
  readonly done: boolean;
}

/** The steps under its note's `## Progress` heading, up to the next heading; empty when it has none. */
export function progressOf(text: string): HelperStep[] {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^##\s+Progress\s*$/i.test(line.trim()));
  if (start === -1) return [];
  const steps: HelperStep[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line.trim())) break;
    const step = /^\s*[-*]\s+\[([ xX])\]\s+(.+?)\s*$/.exec(line);
    if (step !== null) steps.push({ text: step[2]!, done: step[1] !== " " });
  }
  return steps;
}

/** "Progress 3 of 5"; null for a note with no steps. */
export function progressWords(steps: readonly HelperStep[]): string | null {
  return steps.length === 0 ? null : `Progress ${steps.filter((step) => step.done).length} of ${steps.length}`;
}

/**
 * Where an ended helper's thread says it stopped, in place of the box: "Done at 11:20 AM.", its time written as the
 * chat writes its own times beside it.
 */
export function endedWords(helper: Helper): string {
  const at = helper.endedAt === null ? "" : ` at ${new Date(helper.endedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  return `${helper.status === "stopped" ? "Stopped" : "Done"}${at}.`;
}
