/**
 * A mail send from the app is saved once and never tried again: a save can land and lose its answer, and a repeat
 * would post the same line twice until sends carry an idempotency key (2026-12-05, `projects/mail-send-idempotency`).
 * The sender is told the line may have landed, and to check the thread first.
 */
import { describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { MAYBE_SENT, sendMailLine } from "../../../packages/mail/screens/page/MailThread";

const note = "# Talk\n";

function fakeIO(fail: (attempt: number) => unknown) {
  const writes: string[] = [];
  return {
    writes,
    io: {
      read: async () => ({ text: note, etag: "e1", readOnly: false }),
      write: async (_path: string, text: string) => {
        writes.push(text);
        const error = fail(writes.length);
        if (error !== undefined) throw error;
        return {};
      },
    },
  };
}

describe("a mail send from the app", () => {
  test("is saved once and says nothing when it lands", async () => {
    const { io, writes } = fakeIO(() => undefined);
    expect(await sendMailLine(io, "projects/a.md", "dev", "Hello")).toBeNull();
    expect(writes).toHaveLength(1);
  });

  test("whose save fails is not tried again, and says it may have sent", async () => {
    const { io, writes } = fakeIO(() => new Error("the answer was lost"));
    expect(await sendMailLine(io, "projects/a.md", "dev", "Hello")).toBe(MAYBE_SENT);
    expect(writes).toHaveLength(1);
    expect(MAYBE_SENT).toMatch(/may or may not have sent/);
    expect(MAYBE_SENT).toMatch(/Check the thread before/);
  });

  test("refused as a read-only memo says who may post, once", async () => {
    const { io, writes } = fakeIO(() => new ConvexError({ code: "MAIL_READ_ONLY", message: "Only the area's owner posts here." }));
    expect(await sendMailLine(io, "projects/a.md", "dev", "Hello")).toBe("Only the area's owner posts here.");
    expect(writes).toHaveLength(1);
  });
});
