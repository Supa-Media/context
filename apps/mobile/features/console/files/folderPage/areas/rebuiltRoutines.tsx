/**
 * The panel's Routines as the Areas app draws them (`packages/areas/screens/AreaRoutines.tsx`), handed what today's
 * section is handed (`useAreaRoutineTools.ts`): the same notes are written, and only the words are made here.
 */
import { AreaRoutines, type RoutineLine } from "@context/areas/screens";
import { errorWords } from "../../browser/errorWords";
import { clockAt } from "../routineState";
import { draftWords, ROUTINE_ZONE_WORDS, type Draft, type RoutineRow } from "./areaRoutines";
import { lastTone, lastWords, pulseLine, rowLabel, type PanelRoutinesTools } from "./PanelRoutines";

export function RebuiltRoutines({ tools, compact }: { tools: PanelRoutinesTools; compact: boolean }) {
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
