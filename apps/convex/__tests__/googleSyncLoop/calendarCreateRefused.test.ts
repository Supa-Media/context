import { describe, expect, test } from "vitest";
import type { FileStore } from "../../functions/lib/fileOps";
import {
  CalendarCreateRefusedError,
  classifyForwardSyncError,
  writeSharedCalendarDay,
} from "../../functions/lib/filesFns/forwardSyncSupport";

/** A store that reads as empty and records every put: on a create it must never be called (SUPA-484). */
function emptyStore(): FileStore & { puts: unknown[] } {
  const puts: unknown[] = [];
  return {
    puts,
    capabilities: { conditionalWrite: true, conditionalCreate: false, conditionalDelete: true },
    async get() {
      return null;
    },
    async put(...args: unknown[]) {
      puts.push(args);
      throw new Error("a create without conditionalCreate must not call put");
    },
    async list() {
      return { objects: [], truncated: false };
    },
    async delete() {},
  } as unknown as FileStore & { puts: unknown[] };
}

describe("a calendar day note create is refused when storage cannot create absent-only (SUPA-484)", () => {
  test("writeSharedCalendarDay refuses visibly and writes nothing", async () => {
    const store = emptyStore();
    await expect(writeSharedCalendarDay(store, "inbox/calendar/2026/09/2026-09-07.md", "# a day\n")).rejects.toBeInstanceOf(
      CalendarCreateRefusedError,
    );
    expect(store.puts).toEqual([]);
    const error = new CalendarCreateRefusedError();
    expect(classifyForwardSyncError(error).code).toBe("STORAGE_ABSENT_ONLY_CREATES_REQUIRED");
    expect(classifyForwardSyncError(Object.assign(new Error("x"), { code: "no_conditional_create" })).code).toBe(
      "STORAGE_ABSENT_ONLY_CREATES_REQUIRED",
    );
  });
});
