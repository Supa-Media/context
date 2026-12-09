import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { asUser, createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";
import { newPhoneAccount } from "../functions/phoneSignIn";
import { keepTextsGrant } from "../functions/textLinks";

/**
 * The web "Text Tex" handoff (`apps/mobile/features/onboarding/textTex.ts`, context#539) shows only when
 * `texHome.mine` names a line, and promises that the first text lands in the account that signed up. Both halves,
 * proven here end to end on the control plane, since a preview cannot send the sign-in code:
 *
 * - a phone account made at the web's sign-in (`signInUser` → `newPhoneAccount`, `user.phone` set, no code texted to
 *   Tex) is on the one list as `sign_in`, so a text from that number is handed that account's texting grant, never a
 *   new text setup; and `texHome.mine` gives it the line, so the screen shows;
 * - an account made by email has no line, so the screen is skipped, and a text from a number it never confirmed is
 *   "unlinked" (it would start a new account by text, which is why the screen must not show for it).
 *
 * Sabotage record (temporary local edits, reverted; failures measured):
 *   `syncSignInNumber` call dropped from `newPhoneAccount`     1 (the first test: "unlinked")
 */

vi.setConfig({ testTimeout: 60_000 });
afterEach(() => vi.unstubAllEnvs());

const NEWCOMER = "+15555550146";
const STRANGER = "+15555550147";
const TEX = "+15555550177";

function texLineHere() {
  vi.stubEnv("TEX_LINE_NUMBERS", TEX);
  vi.stubEnv("TEX_NUMBER", TEX);
}

async function grantFor(t: TestConvex, phone: string) {
  return await t.run(
    async (ctx) => await keepTextsGrant(ctx, { phone, hashedAccessToken: "a".repeat(64), hashedRefreshToken: "b".repeat(64), expiresAt: Date.now() + 60_000 }),
  );
}

describe("a web sign-up's first text to Tex", () => {
  test("a phone account made at the web's sign-in sees the screen, and its first text is its own account's", async () => {
    texLineHere();
    const t = setupTest();
    const userId: Id<"users"> = await t.run(async (ctx) => await newPhoneAccount(ctx, NEWCOMER));
    await createWorkspace(t, userId, "newcomer", { kind: "personal" });

    expect((await asUser(t, userId).query(api.functions.texHome.mine, {}))?.line).toBe(TEX);
    expect(await grantFor(t, NEWCOMER)).toBe("linked");
    const links = await t.run(async (ctx) => await ctx.db.query("phoneLinks").withIndex("by_phone", (q) => q.eq("phone", NEWCOMER)).collect());
    expect(links.map((row) => [row.userId, row.via])).toEqual([[userId, "sign_in"]]);
  });

  test("an email-only account gets no line, so no screen; a number it never confirmed is not its own", async () => {
    texLineHere();
    const t = setupTest();
    const userId = await createUser(t, "web@example.invalid");
    await createWorkspace(t, userId, "webonly", { kind: "personal" });

    expect((await asUser(t, userId).query(api.functions.texHome.mine, {}))?.line).toBeNull();
    expect(await grantFor(t, STRANGER)).toBe("unlinked");
  });
});
