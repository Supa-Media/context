import { describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { NotReadAhead } from "../features/console/files/fileBrowser/notePrefetch";
import { READ_RETRY_DELAYS_MS, retryUnfinishedRead } from "../features/console/files/fileBrowser/retryRead";

/**
 * Dev, 2026-12-24: a note opened while @supa's workspace object was overloaded for two seconds stayed blank under
 * "it will catch up", because the open asked once and never again.
 */

const busy = () => new ConvexError({ code: "STORAGE_UNSAFE", message: "later" });

/** Runs the reads in `answers` order; an Error is thrown, anything else is answered. */
function run(answers: unknown[], current: () => boolean = () => true) {
  const waited: number[] = [];
  let asked = 0;
  const read = async () => {
    const answer = answers[Math.min(asked, answers.length - 1)];
    asked += 1;
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const result = retryUnfinishedRead({ first: read(), again: read, current, wait: async (ms) => void waited.push(ms) });
  return { result, waited, asked: () => asked };
}

describe("a read the server could not finish is asked again", () => {
  test("it opens once the server has room, waiting longer each time", async () => {
    const r = run([busy(), busy(), "the note"]);
    await expect(r.result).resolves.toBe("the note");
    expect(r.waited).toEqual([1_000, 2_000]);
    expect(r.asked()).toBe(3);
  });

  test("a read that answers is asked once", async () => {
    const r = run(["the note"]);
    await expect(r.result).resolves.toBe("the note");
    expect(r.asked()).toBe(1);
  });

  test("a list's read that had nothing for the note is replaced at once by the note's own", async () => {
    const r = run([new NotReadAhead(), "the note"]);
    await expect(r.result).resolves.toBe("the note");
    expect(r.waited).toEqual([]);
    expect(r.asked()).toBe(2);
    await expect(run([new NotReadAhead(), "x"], () => false).result).rejects.toBeInstanceOf(NotReadAhead);
  });

  test("it gives up with the server's own answer, never a loop", async () => {
    const r = run([busy()]);
    await expect(r.result).rejects.toMatchObject({ data: { code: "STORAGE_UNSAFE" } });
    expect(r.asked()).toBe(READ_RETRY_DELAYS_MS.length + 1);
  });

  test("a refusal or a lost connection is passed on at once", async () => {
    for (const error of [new ConvexError({ code: "FORBIDDEN", message: "no" }), new ConvexError({ code: "FILE_NOT_FOUND", message: "no" }), new TypeError("offline")]) {
      const r = run([error]);
      await expect(r.result).rejects.toBe(error);
      expect(r.asked()).toBe(1);
    }
  });

  test("access taken away between tries is the answer", async () => {
    const r = run([busy(), new ConvexError({ code: "FORBIDDEN", message: "no" })]);
    await expect(r.result).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    expect(r.asked()).toBe(2);
  });

  test("a note the person has left is not read again", async () => {
    let here = true;
    const r = run([busy(), "the note"], () => {
      const was = here;
      here = false; // left during the wait
      return was;
    });
    await expect(r.result).rejects.toMatchObject({ data: { code: "STORAGE_UNSAFE" } });
    expect(r.asked()).toBe(1);
  });
});
