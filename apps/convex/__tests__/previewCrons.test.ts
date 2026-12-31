/**
 * On a per-branch preview every scheduled job runs at most hourly (`functions/lib/previewCrons.ts`), and anywhere
 * else every job keeps its own pace.
 *
 * Sabotage (temporary local edits, reverted):
 *  - `pacedAsPreview` always false: "a preview runs every job at most hourly" fails;
 *  - `pacedAsPreview` true for any `APP_ENV`: "production and staging keep every job's own pace" fails;
 *  - `previewInterval` dropping jobs slower than an hour to an hour: "a job slower than an hour keeps its pace" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { pacedAsPreview, previewInterval } from "../functions/lib/previewCrons";

type Job = { schedule: { type: string; seconds?: number; minutes?: number; hours?: number } };

const PREVIEW = { APP_ENV: "preview", PREVIEW_NAME: "pr42" };
const saved = { ...process.env };

/** The jobs `crons.ts` registers with `env` in `process.env`. */
async function jobsWith(env: Record<string, string>): Promise<Record<string, Job>> {
  vi.resetModules();
  process.env = { ...saved, APP_ENV: "", PREVIEW_NAME: "", ...env };
  const crons = (await import("../crons")).default as unknown as { crons: Record<string, Job> };
  return crons.crons;
}

const seconds = (job: Job) => (job.schedule.seconds ?? 0) + (job.schedule.minutes ?? 0) * 60 + (job.schedule.hours ?? 0) * 3600;

afterEach(() => {
  process.env = { ...saved };
  vi.resetModules();
});

describe("scheduled jobs on a preview", () => {
  test("a preview runs every job at most hourly, and registers the same jobs", async () => {
    const live = await jobsWith({ APP_ENV: "production" });
    const preview = await jobsWith(PREVIEW);
    expect(Object.keys(preview).sort()).toEqual(Object.keys(live).sort());
    for (const [name, job] of Object.entries(preview)) {
      expect(seconds(job), name).toBeGreaterThanOrEqual(3600);
      expect(job.schedule.type, name).toBe("interval");
    }
    // The minute jobs are what cost: at least one exists in production, or this proves nothing.
    expect(Object.values(live).some((job) => seconds(job) === 60)).toBe(true);
  });

  test("production and staging keep every job's own pace", async () => {
    const production = await jobsWith({ APP_ENV: "production" });
    const staging = await jobsWith({ APP_ENV: "staging", PREVIEW_NAME: "pr42" });
    expect(staging).toEqual(production);
    expect(Object.values(production).some((job) => seconds(job) < 3600)).toBe(true);
  });

  test("a job slower than an hour keeps its pace", () => {
    expect(previewInterval({ hours: 24 })).toEqual({ hours: 24 });
    expect(previewInterval({ hours: 1 })).toEqual({ hours: 1 });
    expect(previewInterval({ minutes: 1 })).toEqual({ hours: 1 });
    expect(previewInterval({ minutes: 30 })).toEqual({ hours: 1 });
  });

  test("one timer covers both recovery queues and Gmail keeps a five-minute recovery timer", async () => {
    const live = await jobsWith({ APP_ENV: "production" });
    expect(Object.keys(live).filter(name => seconds(live[name]!) === 60).sort()).toEqual([
      "push waiting rows to workspace objects",
    ]);
    expect(seconds(live["copy mail into notes for flagged people"]!)).toBe(300);
  });

  test("only a preview's own variables pace it", () => {
    expect(pacedAsPreview(PREVIEW)).toBe(true);
    expect(pacedAsPreview({ APP_ENV: "preview" })).toBe(false);
    expect(pacedAsPreview({ APP_ENV: "preview", PREVIEW_NAME: "main" })).toBe(false);
    expect(pacedAsPreview({ APP_ENV: "production", PREVIEW_NAME: "pr42" })).toBe(false);
  });
});
