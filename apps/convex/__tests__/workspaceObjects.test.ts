/** What a step against a workspace object logs when it fails (`lib/workspaceObjects/failures.ts`), and a gone row's place in it. */

import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";
import { failureOf, reasonOf } from "../functions/lib/workspaceObjects/failures";
import { objectRowOf } from "../functions/lib/workspaceObjects/rows";

test("a gone row is never sent, and a live one carries the object's clock (0 when none)", () => {
  const plan = { _id: "r2", path: "projects/plan.md", kind: "file" as const };
  expect(objectRowOf({ ...plan, goneAt: 1 }, 5)).toBeNull();
  expect(objectRowOf(plan, 5)).toMatchObject({ objectAt: 0 });
  expect(objectRowOf({ ...plan, objectAt: 77 }, 5)).toMatchObject({ objectAt: 77, at: 5 });
});

describe("failure logs", () => {
  test("carry a ConvexError's code and never its message", async () => {
    expect(failureOf(new ConvexError({ code: "KEY_UNAVAILABLE", message: "secret words" }))).toMatchObject({ error: "ConvexError", code: "KEY_UNAVAILABLE", reason: "other" });
    expect(failureOf(Object.assign(new Error("x"), { code: "WORKSPACE_MISMATCH" }))).toMatchObject({ error: "Error", code: "WORKSPACE_MISMATCH", reason: "other" });
    expect(failureOf(new Error("note body here"))).toMatchObject({ error: "Error", reason: "other" });
    expect(failureOf(new ConvexError({ code: "has spaces and is long enough to be text" }))).toMatchObject({ error: "ConvexError", reason: "other" });
    const listed = failureOf(new Error("S3 LIST notes/Secret Plans.md failed with 503: SlowDown"));
    expect(listed).toMatchObject({ error: "Error", reason: "storage_list_503" });
    expect(JSON.stringify(listed)).not.toContain("Secret");
    expect(failureOf(new Error("S3 GET response exceeds 10 bytes")).reason).toBe("storage_get_too_large");
    expect(failureOf(new Error("logical-delete prefix listing made no progress")).reason).toBe("listing_no_progress");
    expect(JSON.stringify(failureOf(new ConvexError({ code: "X", message: "secret words" })))).not.toContain("secret");
    const thrown = new TypeError("Cannot read properties of undefined (reading 'body') for notes/Secret.md");
    thrown.stack = "TypeError: Cannot read properties of undefined (reading 'body') for notes/Secret.md\n    at verdictOf (/repo/apps/convex/functions/lib/workspaceObjects/rows.ts:180:12)\n    at async openNotes (file:///repo/door.ts:210:3)";
    const where = failureOf(thrown);
    expect(where.at).toBe("verdictOf@rows.ts:180 < openNotes@door.ts:210");
    expect(JSON.stringify(where)).not.toContain("Secret");
  });

  test("an unknown TypeError keeps only listed words, and a dropped connection is a network failure", () => {
    expect(reasonOf(new TypeError("Invalid header value for Secret Plans"))).toBe("type_error_invalid_header_value");
    expect(reasonOf(new TypeError("error sending request for url (https://gateway.example.test/internal/workspace-store)"))).toBe("network");
  });
});
