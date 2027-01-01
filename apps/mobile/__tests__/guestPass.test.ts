/**
 * The words the guest page says when a code didn't go or didn't open anything (`features/guest/guestPass.ts`). The rules
 * are the server's (`apps/convex/__tests__/guestPass.test.ts`).
 */

import { describe, expect, test } from "@jest/globals";
import { guestStartError, guestVerifyError } from "../features/guest/guestPass";

describe("what the page says", () => {
  test("a sent code says nothing, and every failure says what to do", () => {
    expect(guestStartError("sent")).toBeNull();
    expect(guestVerifyError("ok")).toBeNull();
    for (const status of ["invalid_phone", "too_many", "unavailable", "failed"] as const) expect(guestStartError(status)).toMatch(/\.$/);
    for (const status of ["wrong", "too_many", "unavailable"] as const) expect(guestVerifyError(status)).toMatch(/\.$/);
  });
});
