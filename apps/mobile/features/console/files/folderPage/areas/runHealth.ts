/**
 * What the bot runner's own check (`infra/bot-runner/src/health.js`) reads as on the Bots page: "Needs you", a short
 * reason, and the one fix for its cause (the bot runner mocks, fix 3). The gateway's `why` picks the fix; its `words`
 * give the numbers (how long the mail waited, how many runs failed). Also the Workspace row's words: whether the
 * bot's files carry over to its next run (`workspace: {kept, at}`).
 */

import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import type { RunHealth } from "./runSetup";

/** The one way out of each cause: Billing's sign-in, the Keys row, the newest run's transcript, or a fresh workspace. */
export type HealthFix = "reconnect" | "keys" | "last-run" | "fresh";

export const FIX_LABEL: Readonly<Record<HealthFix, string>> = {
  reconnect: "Reconnect",
  keys: "Check keys",
  "last-run": "Open last run",
  fresh: "Start fresh next run",
};

export interface HealthLine {
  /** "Mail waiting 40 min": short enough for a list row, never cut mid-word. */
  readonly reason: string;
  readonly fix: HealthFix | null;
}

const number = (words: string, pattern: RegExp) => {
  const found = pattern.exec(words);
  return found === null ? null : Number(found[1]);
};

/** The reason and fix for a runner check that is not ok, or null for one that is. */
export function healthLine(health: RunHealth): HealthLine | null {
  if (health.ok) return null;
  if (health.why === "no sign-in") return { reason: "No model sign-in", fix: "reconnect" };
  if (health.why === "no access") return { reason: "Context couldn't sign it in", fix: "keys" };
  if (health.why === "failing") {
    const runs = number(health.words, /last (\d+) runs/i);
    return { reason: runs === null ? "Its runs are failing" : `Last ${runs} runs failed`, fix: "last-run" };
  }
  if (health.why === "stuck") {
    const minutes = number(health.words, /waited (\d+) minutes/i);
    return { reason: minutes === null ? "Mail waiting, no run started" : `Mail waiting ${minutes} min`, fix: "fresh" };
  }
  return { reason: health.words, fix: null };
}

/** "just now", "5 min ago", "2 hr ago", "3 days ago". */
export function agoWords(at: number, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

export interface KeptWorkspace {
  readonly kept: boolean;
  readonly at: number | null;
}

/** The Workspace row's value: kept since its last run, fresh next run (asked for, or nothing kept), or unknown. */
export function workspaceWords(workspace: KeptWorkspace | undefined, fresh: boolean, now: number = Date.now()): string {
  if (fresh) return "Fresh next run";
  if (workspace === undefined || !workspace.kept) return "Nothing kept";
  return workspace.at === null ? "Kept" : `Kept · last run ${agoWords(workspace.at, now)}`;
}

/** The newest run transcript beside the card (`bots/<owner>/<bot>/sessions/<UTC timestamp>.md`), or null. */
export function lastRunNote(cardPath: string, paths: readonly string[]): string | null {
  const folder = `${cardPath.replace(/\/about\.md$/, "")}/sessions/`;
  const runs = paths.filter((path) => path.startsWith(folder) && isNotePath(path) && !path.slice(folder.length).includes("/"));
  runs.sort();
  return runs[runs.length - 1] ?? null;
}
