/**
 * A new workspace's starting files are written together, not one after another (t114, 2026-12-01).
 *
 * One at a time, each file cost three storage round trips in a row, and the layout was most of a new workspace's
 * setup time. The files are independent, so they now go out a few at a time. The add-only guard is unchanged: a key
 * that is already there is skipped, never overwritten, and results still read in file order.
 *
 * Sabotage (checked): set `SCAFFOLD_CONCURRENCY` to 1 and the first case fails; drop the retry loop in
 * `scaffoldContext` and the last two fail.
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
    const result = await scaffoldContext(store, { structureTemplate: "para", retryMs: [1, 1] });
    expect(result.reason).toBe("partial");
    expect(result.missing).toEqual(["areas/about.md"]);
    expect(result.error).toBe("refused");
    expect(result.written).toContain("archive/about.md");
  });

  test("tries a refused write again, so one bad moment does not cost a folder (Dev2, 2026-12-30)", async () => {
    const store = slowStore({});
    const put = store.put.bind(store);
    let refusals = 2;
    const tried: string[] = [];
    (store as { put: unknown }).put = (key: string, body: string) => {
      tried.push(key);
      return key === "archive/about.md" && refusals-- > 0 ? Promise.reject(new Error("refused")) : put(key, body);
    };
    const result = await scaffoldContext(store, { structureTemplate: "para", retryMs: [1, 1] });
    expect(result.reason).toBe("created");
    expect(result.missing).toEqual([]);
    expect(result.error).toBeUndefined();
    // Only the refused file is tried again.
    expect(tried).toHaveLength(scaffoldFiles("para").length + 2);
  });

  test("a write that landed although its answer was lost is not written over", async () => {
    const store = slowStore({});
    const put = store.put.bind(store);
    let lost = false;
    (store as { put: unknown }).put = async (key: string, body: string) => {
      const answer = await put(key, body);
      if (key !== "archive/about.md" || lost) return answer;
      lost = true;
      store.raw.set(key, "edited meanwhile");
      throw new Error("connection reset");
    };
    const result = await scaffoldContext(store, { structureTemplate: "para", retryMs: [1] });
    expect(result.reason).toBe("created");
    expect(result.skipped).toContain("archive/about.md");
    expect(store.raw.get("archive/about.md")).toBe("edited meanwhile");
  });
});
