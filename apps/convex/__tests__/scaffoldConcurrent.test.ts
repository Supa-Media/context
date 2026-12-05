/**
 * A new workspace's starting files are written together, not one after another (t114, 2026-12-01).
 *
 * One at a time, each file cost three storage round trips in a row, and the layout was most of a new workspace's
 * setup time. The files are independent, so they now go out a few at a time. The add-only guard is unchanged: a key
 * that is already there is skipped, never overwritten, and results still read in file order.
 *
 * Sabotage (checked): set `SCAFFOLD_CONCURRENCY` to 1 and the first case fails.
 */

import { describe, expect, test } from "vitest";
import { scaffoldContext, scaffoldFiles } from "../functions/lib/scaffold/run";
import type { ScaffoldStore } from "../functions/lib/scaffold/store";

function slowStore(existing: Record<string, string>) {
  const raw = new Map(Object.entries(existing));
  let inFlight = 0;
  let peak = 0;
  const round = async <T>(answer: () => T): Promise<T> => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight -= 1;
    return answer();
  };
  const store = {
    raw,
    peak: () => peak,
    get: (key: string) =>
      round(() => {
        const body = raw.get(key);
        return body === undefined ? null : { etag: "e", text: async () => body };
      }),
    put: (key: string, body: string) =>
      round(() => {
        raw.set(key, body);
        return { etag: "e" };
      }),
    list: async () => ({ objects: [], delimitedPrefixes: [] }),
  };
  return store as unknown as ScaffoldStore & { raw: Map<string, string>; peak: () => number };
}

describe("laying out a new workspace", () => {
  test("writes its starting files together, in file order", async () => {
    const store = slowStore({});
    const result = await scaffoldContext(store, { structureTemplate: "para" });
    expect(result.reason).toBe("created");
    expect(store.peak()).toBeGreaterThan(1);
    expect(result.written).toEqual(scaffoldFiles("para").map((file) => file.key));
  });

  test("still never overwrites a key that is already there", async () => {
    const store = slowStore({ "projects/about.md": "mine" });
    const result = await scaffoldContext(store, { structureTemplate: "para", resume: true });
    expect(store.raw.get("projects/about.md")).toBe("mine");
    expect(result.skipped).toContain("projects/about.md");
    expect(result.written).not.toContain("projects/about.md");
  });

  test("reports a refused write as missing, and the rest still land", async () => {
    const store = slowStore({});
    const put = store.put.bind(store);
    (store as { put: unknown }).put = (key: string, body: string) =>
      key === "areas/about.md" ? Promise.reject(new Error("refused")) : put(key, body);
    const result = await scaffoldContext(store, { structureTemplate: "para" });
    expect(result.reason).toBe("partial");
    expect(result.missing).toEqual(["areas/about.md"]);
    expect(result.error).toBe("refused");
    expect(result.written).toContain("archive/about.md");
  });
});
