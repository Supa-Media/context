import { describe, expect, test } from "@jest/globals";
import {
  meaningFailureLine,
  meaningProgressLine,
  meaningStatePill,
  priorityLine,
} from "../features/admin/meaningIndexes";

/**
 * The staff console's search-by-meaning panel, as words. The rules worth a red
 * test: an owner's off reads as off, and a failure says which call failed.
 */

const row = (fields: Partial<Parameters<typeof meaningStatePill>[0]> = {}) => ({
  status: "failed" as const,
  enabled: true,
  ...fields,
});

describe("the indexing panel's words", () => {
  test("a failure names the call that failed", () => {
    expect(meaningFailureLine({ errorCode: "REFUSED", errorCause: "http_400" })).toBe(
      "Cloudflare refused a request (http_400)",
    );
    expect(meaningFailureLine({ errorCode: "STORE_FAILED", errorCause: null })).toBe(
      "Could not save progress to the bucket",
    );
    expect(meaningFailureLine({ errorCode: null, errorCause: null })).toBeNull();
  });

  test("progress reads as notes done of the total", () => {
    expect(meaningProgressLine({ notesIndexed: 40, notesPending: 703 })).toBe("40 of 743 notes");
    expect(meaningProgressLine({ notesIndexed: null, notesPending: null })).toBe("—");
  });

  test("an owner's off reads as off, and a failure stands out", () => {
    expect(meaningStatePill(row({ enabled: false, status: "off" })).label).toBe("Turned off by owner");
    expect(meaningStatePill(row()).tone).toBe("crit");
  });

  test("indexing tiers read as T0, T1, T2 with what each holds", () => {
    expect(
      priorityLine([
        { priority: 1, indexed: 300, pending: 0 },
        { priority: 2, indexed: 12, pending: 30 },
        { priority: 3, indexed: 0, pending: 1200 },
      ]),
    ).toBe("T0 Everything else 300/300 · T1 Inbox 12/42 · T2 Archive 0/1,200");
    expect(priorityLine(null)).toBeNull();
  });

});
