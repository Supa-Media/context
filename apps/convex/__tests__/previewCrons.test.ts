import { afterEach, describe, expect, test, vi } from "vitest";
import { omitPreviewCrons } from "../functions/lib/previewCrons";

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
  test("a pull request preview registers no Convex timers", async () => {
    expect(await jobsWith(PREVIEW)).toEqual({});
  });

  test("production has one hourly cleanup for short-lived passes", async () => {
    const jobs = await jobsWith({ APP_ENV: "production" });
    expect(seconds(jobs["sweep expired bot helpers"]!)).toBe(3600);
    expect(jobs["sweep page-picture passes nobody spent"]).toBeUndefined();
    expect(jobs["sweep expired vault links"]).toBeUndefined();
    expect(jobs["sweep expired texted sign-in links"]).toBeUndefined();
  });

  test("production and staging keep every job's own pace", async () => {
    const production = await jobsWith({ APP_ENV: "production" });
    const staging = await jobsWith({ APP_ENV: "staging", PREVIEW_NAME: "pr42" });
    expect(staging).toEqual(production);
    expect(Object.values(production).some((job) => seconds(job) < 3600)).toBe(true);
  });

  test("one timer looks for lost access pushes and Gmail keeps a five-minute recovery timer", async () => {
    const live = await jobsWith({ APP_ENV: "production" });
    expect(Object.keys(live).filter(name => seconds(live[name]!) === 60).sort()).toEqual([
      "push waiting access to workspace objects",
    ]);
    expect(seconds(live["copy mail into notes for flagged people"]!)).toBe(300);
  });

  test("only a named preview can skip timers", () => {
    expect(omitPreviewCrons(PREVIEW)).toBe(true);
    expect(omitPreviewCrons({ APP_ENV: "preview" })).toBe(false);
    expect(omitPreviewCrons({ APP_ENV: "preview", PREVIEW_NAME: "main" })).toBe(false);
    expect(omitPreviewCrons({ APP_ENV: "production", PREVIEW_NAME: "pr42" })).toBe(false);
  });
});
