import { describe, expect, test } from "@jest/globals";
import { createSaveLedger } from "../features/console/files/fileBrowser/saveLedger";

/**
 * The ledger answers "what did this device write on top of that version" —
 * and only about writes that landed after the read or write being judged left,
 * because a bucket's etag is a hash of the bytes and comes back when the text
 * does (`saveLedger.ts`).
 */
describe("the save ledger", () => {
  test("follows this device's own writes from a version, newest last", () => {
    const ledger = createSaveLedger();
    const since = ledger.tick();
    ledger.landed("a.md", { base: "e1", etag: "e2", text: "two" });
    ledger.landed("a.md", { base: "e2", etag: "e3", text: "three" });
    expect(ledger.newestFrom("a.md", "e1", since)).toEqual({ text: "three", etag: "e3" });
    expect(ledger.newestFrom("a.md", "e3", since)).toBeNull();
    expect(ledger.newestFrom("b.md", "e1", since)).toBeNull();
  });

  test("a write that landed before the read left is not news to it", () => {
    const ledger = createSaveLedger();
    // Text A (etag hA) became B, then went back to A: the bucket is at hA again.
    ledger.landed("a.md", { base: "hA", etag: "hB", text: "B" });
    ledger.landed("a.md", { base: "hB", etag: "hA", text: "A" });
    const since = ledger.tick();
    expect(ledger.newestFrom("a.md", "hA", since)).toBeNull();
  });

  test("a cycle of its own writes cannot hold it", () => {
    const ledger = createSaveLedger();
    ledger.landed("a.md", { base: "hA", etag: "hB", text: "B" });
    ledger.landed("a.md", { base: "hB", etag: "hA", text: "A" });
    expect(ledger.newestFrom("a.md", "hA", 0)).not.toBeNull();
  });

  test("a write given up on is kept against the version it was sent on, until settled", () => {
    let now = 0;
    const ledger = createSaveLedger(() => now);
    ledger.gaveUp("a.md", { base: "e1", text: "mine" });
    expect(ledger.abandoned("a.md", "e1")?.text).toBe("mine");
    expect(ledger.abandoned("a.md", "e2")).toBeNull();
    now = 11 * 60_000;
    expect(ledger.abandoned("a.md", "e1")).toBeNull();
    now = 0;
    ledger.settleAbandoned("a.md");
    expect(ledger.abandoned("a.md", "e1")).toBeNull();
  });
});
