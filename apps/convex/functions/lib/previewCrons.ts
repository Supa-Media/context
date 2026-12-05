/**
 * On a per-branch preview, every scheduled job runs at most hourly (Finance, 2026-12-02: previews should not run
 * pollers; Convex overage cut, part 3).
 *
 * A preview holds only seeded, fictional data and lives for hours or days, yet it registered every production job:
 * four each minute, the rest every 5 to 30 minutes, about 8,000 function calls a day per preview, on the team's shared
 * allowance, with nothing to sweep and nobody to sync. Every job here is a sweep or a backstop for work that is also
 * scheduled the moment it is asked for (a lost push, an object that was down), so a preview still runs each of them,
 * only hourly: about 1,300 calls a day.
 *
 * Only pacing changes, never which jobs exist or what they do, so this widens nothing and does not need
 * `previewName`'s every leg: `APP_ENV` is `preview` and `PREVIEW_NAME` is `pr<N>`, as `deploy-preview.yml` sets them
 * before it pushes. Production and staging set their own `APP_ENV`. If the variables are not readable where Convex
 * reads this file, every job keeps its production pace, as before.
 */

import type { Crons } from "convex/server";
import { PREVIEW_NAME_PATTERN } from "./previewDeployment";

type Environment = Record<string, string | undefined>;
type Interval = { seconds?: number; minutes?: number; hours?: number };

/** Whether this deployment is a preview, for pacing only. */
export function pacedAsPreview(env: Environment = process.env): boolean {
  return env.APP_ENV === "preview" && PREVIEW_NAME_PATTERN.test(env.PREVIEW_NAME ?? "");
}

const HOUR_SECONDS = 3600;

/** The interval a preview runs at: the job's own when it is an hour or longer, else an hour. */
export function previewInterval(schedule: Interval): Interval {
  const seconds = (schedule.seconds ?? 0) + (schedule.minutes ?? 0) * 60 + (schedule.hours ?? 0) * HOUR_SECONDS;
  return seconds >= HOUR_SECONDS ? schedule : { hours: 1 };
}

/** Make `crons.interval` register every job at most hourly on a preview; anywhere else, `crons` as is. */
export function paceForPreview(crons: Crons, env: Environment = process.env): Crons {
  if (!pacedAsPreview(env)) return crons;
  const interval = crons.interval.bind(crons) as (...args: unknown[]) => void;
  crons.interval = ((identifier: string, schedule: Interval, ...rest: unknown[]) =>
    interval(identifier, previewInterval(schedule), ...rest)) as Crons["interval"];
  return crons;
}
