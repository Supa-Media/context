/**
 * The area panel's Routines: one row per note in `<area>/routines/<how often>/`, edited in place, drawn by
 * `packages/areas/screens/AreaRoutines.tsx`. What is written is `useAreaRoutineTools.ts`'s; only the words are made here.
 * "Run now" sends one out of turn, under the same cap (Dev, 2026-11-27: "add the run now button for every routine").
 */
import { AreaRoutines, type RoutineLine } from "@context/areas/screens";
import { errorWords } from "../../browser/errorWords";
import type { StatusTone } from "../../../../design/components/StatusWords";
import { clockAt, type Outcome } from "../routineState";
import { draftWords, ROUTINE_ZONE_WORDS, type Draft, type RoutineBudget, type RoutineRow } from "./areaRoutines";

export interface PanelRoutinesTools {
  /** The area's folder and the Areas folder, for the editor's sentence. */
  readonly area: string;
  readonly root: string;
  readonly areaName: string;
  readonly routines: readonly RoutineRow[];
  /** The bot routines go to and its week here; null when no bot holds the area; undefined while the state loads. */
  readonly budget: RoutineBudget | null | undefined;
  /** What pulse checks would write for this area's modes, by title, for the empty state. */
  readonly pulse: readonly string[];
  readonly canEdit: boolean;
  readonly now: number;
  /** A routine's draft as its note is now. */
  readonly draftOf: (path: string) => Draft | null;
  /** Writes a new routine's note and opens it: null once written, or why not. Absent for a reader. */
  readonly create?: (draft: Draft) => Promise<string | null>;
  /** Writes one change to a routine (its front matter, or its folder): its path after, or why not. Absent for a reader. */
  readonly change?: (path: string, before: Draft, after: Draft) => Promise<{ path: string } | { problem: string }>;
  /** Whether a bot holds the area (owner, or delegate under a person): routines go to it, so none is no section. */
  readonly hasBot: boolean;
  /** Whether pulse checks are on: a routine they wrote runs here. */
  readonly pulseIsOn?: boolean;
  /** Turns on pulse checks: null once written, or why not. Absent for a reader. */
  readonly pulseOn?: () => Promise<string | null>;
  /** Opens a routine's note. */
  readonly open: (path: string) => void;
  /** Run now: sends the routine to its bot out of turn, under the same cap: null once asked, or why not. Absent for a reader. */
  readonly runNow?: (path: string) => Promise<string | null>;
}

export function PanelRoutines({ tools, compact }: { tools: PanelRoutinesTools; compact: boolean }) {
  const { area, root, budget, canEdit, pulseOn } = tools;
  const bot = budget?.bot ?? null;
  return (
    <AreaRoutines
      compact={compact}
      routines={tools.routines.map((routine) => lineOf(routine, tools))}
      week={weekOf(budget)}
      none={bot === null ? "No routines yet. A routine is a job Context sends this area's bot on a schedule." : `No routines yet. Context sends each one to ${bot} on time, and the answer comes back in Mail.`}
      pulse={!canEdit || pulseOn === undefined || (tools.pulseIsOn === true && tools.routines.length > 0) ? null : { adds: pulseLine(tools.pulse, tools.areaName), turnOn: pulseOn }}
      draftOf={tools.draftOf}
      create={canEdit ? (tools.create ?? null) : null}
      change={canEdit ? (tools.change ?? null) : null}
      open={tools.open}
      words={(draft: Draft) => {
        const said = draftWords(area, root, draft);
        // Every few hours has no hour of the day to name a zone for.
        return said === "" ? "" : draft.repeats === "Hourly" ? `${said}.` : `${said}, ${ROUTINE_ZONE_WORDS}.`;
      }}
      errorWords={errorWords}
    />
  );
}

function lineOf(routine: RoutineRow, { budget, now, runNow }: PanelRoutinesTools): RoutineLine {
  const { path, title, mode, paused, problem, last } = routine;
  const bot = budget?.bot ?? null;
  const next = routine.next == null ? null : clockAt(routine.next, now);
  const [words, detail, tone] = last ? lastWords(last, bot, now) : ["", "", "muted" as const];
  return {
    path,
    title,
    when: [paused ? "Paused" : "", routine.when, paused || next === null ? "" : `next ${next}`, mode ?? ""].filter((each) => each !== "").join(" · "),
    problem,
    last: last === undefined ? "asking" : last === null ? null : { tone: lastTone(tone), words, detail },
    label: rowLabel(routine, next, bot, now),
    run: runNow === undefined || problem !== null || paused || budget === null ? null : () => runNow(path),
  };
}

function weekOf(budget: PanelRoutinesTools["budget"]): { words: string; warn: boolean } | "asking" | null {
  if (budget === undefined) return "asking";
  if (budget === null) return { words: "This area names no bot, so its routines aren't sent. Pick one under Owner.", warn: true };
  const { bot, used, cap } = budget;
  if (used === null) return null;
  if (cap === null) return { words: `${bot} · ${used}% of its week here this week, no cap`, warn: false };
  if (used >= cap) return { words: `${bot} has spent its ${cap}% here this week. Routines wait until Monday.`, warn: true };
  return { words: `${bot} · ${used}% of its ${cap}% here this week`, warn: false };
}

/** "Adds Improve metric loop and Manager loop, from Finance's modes. Each is a note you can change." */
export function pulseLine(pulse: readonly string[], area: string): string {
  if (pulse.length <= 1) return `Adds ${pulse[0] ?? "Improve metric loop"}. It's a note you can change.`;
  const list = `${pulse.slice(0, -1).join(", ")} and ${pulse[pulse.length - 1]}`;
  return `Adds ${list}, from ${area}'s modes. Each is a note you can change.`;
}

/** What a screen reader says for a row: everything the row shows, in the order it shows it. */
export function rowLabel(routine: RoutineRow, next: string | null, bot: string | null, now: number): string {
  const parts = [routine.title];
  if (routine.mode !== null) parts.push(`for the ${routine.mode}`);
  if (routine.problem !== null) return [...parts, `won't run: ${routine.problem}`].join(", ");
  parts.push(routine.when || "no schedule");
  if (routine.paused) parts.push("paused");
  else if (next !== null) parts.push(`next ${next}`);
  if (routine.last) {
    const [word, rest] = lastWords(routine.last, bot, now);
    parts.push(`last run: ${word}${rest ? `, ${rest}` : ""}`);
  }
  return parts.join(", ");
}

/** A last run as words: the outcome and what follows it. */
export function lastWords(last: NonNullable<RoutineRow["last"]>, bot: string | null, now: number): [string, string, "ok" | "muted" | "warn" | "crit"] {
  if (last.at === null || last.outcome === null) return ["Hasn't run yet", "", "muted"];
  const at = clockAt(last.at, now);
  const said: Record<Outcome, [string, string, "ok" | "muted" | "warn" | "crit"]> = {
    sent: last.answeredAt !== null ? ["Answered", clockAt(last.answeredAt, now), "ok"] : ["Not answered yet", `sent ${at}`, "muted"],
    held: ["Held", `${at}, sends again Monday`, "warn"],
    no_bot: ["Not sent", "no bot holds this area", "warn"],
    failed: [`Didn't reach ${bot ?? "the bot"}`, at, "crit"],
  };
  return said[last.outcome];
}

/** A last run's tone as the status words draw it: green underline answered, amber waiting, red highlighter failed. */
export function lastTone(tone: "ok" | "muted" | "warn" | "crit"): StatusTone {
  return tone === "ok" ? "ok" : tone === "warn" ? "waiting" : tone === "crit" ? "blocked" : "quiet";
}
