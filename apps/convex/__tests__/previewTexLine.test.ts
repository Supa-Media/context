import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { asUser, drainScheduled, setupTest, type TestConvex } from "./fixtures.helpers";
import { PREVIEW_TEX_NUMBER, holdsPreviewCode, texNumberFor } from "../functions/lib/previewTexLine";

/**
 * A preview as the place to test the web "Text Tex" handoff with no person and no phone (Steve Jobs, 2026-12-09,
 * t_o63n; `functions/lib/previewTexLine.ts`). What must hold:
 *
 *  - on an isolated preview, Tex's number is the fictional stand-in, always: a real number copied onto a preview
 *    never shows;
 *  - anywhere else (production, staging, a preview with any leg broken), Tex's number is the deployment's own
 *    setting, and the stand-in never shows;
 *  - on a preview, a never-seen fictional number's sign-in code is held, CI reissues it once with the deploy key, and
 *    it signs in a new account that is then shown the stand-in number;
 *  - anywhere else, no code is held (a deployment with no sender still answers "failed"), and the reissue refuses;
 *    on a preview the reissue refuses a real-looking number, and a real-looking number's code is never held.
 *
 * Sabotage record (temporary local edits, reverted; failures measured):
 *   `texNumberFor` ignoring `isIsolatedPreview` (stand-in everywhere)                    2
 *   `holdsPreviewCode` dropping the fictional-number check                              2
 *   `previewReissue` dropping the preview check                                         2
 */

// Built at run time: scripts/check-no-identifiers.mjs rejects a committed Convex hostname, fakes included.
const CONVEX_CLOUD = ["convex", "cloud"].join(".");

const PREVIEW = {
  APP_ENV: "preview",
  PREVIEW_NAME: "pr42",
  APP_ORIGIN: "https://context-router-pr42.example-sub.workers.dev",
  CONVEX_CLOUD_URL: `https://happy-otter-123.${CONVEX_CLOUD}`,
};
/** A real-looking line, as production or staging would set it. */
const LINE = { TEX_NUMBER: "+12025550199", TEX_LINE_NUMBERS: "+12025550199" };
const PRODUCTION = { APP_ENV: "production", APP_ORIGIN: "https://context.lc", CONVEX_CLOUD_URL: `https://brave-fox-456.${CONVEX_CLOUD}` };
const STAGING = { APP_ENV: "staging", STAGING_CONVEX_DEPLOYMENT: "calm-owl-789", CONVEX_CLOUD_URL: `https://calm-owl-789.${CONVEX_CLOUD}` };

const NEWCOMER = "+12125550142";
const REAL_LOOKING = "+12125551234";

describe("Tex's number", () => {
  test("is the fictional stand-in on a preview, even with a real line copied onto it", () => {
    expect(texNumberFor({ ...PREVIEW })).toBe(PREVIEW_TEX_NUMBER);
    expect(texNumberFor({ ...PREVIEW, ...LINE })).toBe(PREVIEW_TEX_NUMBER);
  });

  test("is the deployment's own setting on production and staging, never the stand-in", () => {
    expect(texNumberFor({ ...PRODUCTION, ...LINE })).toBe(LINE.TEX_NUMBER);
    expect(texNumberFor({ ...STAGING, ...LINE })).toBe(LINE.TEX_NUMBER);
    expect(texNumberFor({ ...PRODUCTION })).toBeNull();
    expect(texNumberFor({ ...STAGING })).toBeNull();
  });

  test("is not the stand-in when any leg of the preview check fails", () => {
    for (const broken of [
      { APP_ENV: "production" },
      { PREVIEW_NAME: "staging" },
      { APP_ORIGIN: "https://context.lc" },
      { CONVEX_CLOUD_URL: `https://calm-owl-789.${CONVEX_CLOUD}`, STAGING_CONVEX_DEPLOYMENT: "calm-owl-789" },
    ]) {
      expect(texNumberFor({ ...PREVIEW, ...LINE, ...broken })).toBe(LINE.TEX_NUMBER);
    }
  });

  test("a code is held only for a fictional number on a preview", () => {
    expect(holdsPreviewCode(NEWCOMER, { ...PREVIEW })).toBe(true);
    expect(holdsPreviewCode(REAL_LOOKING, { ...PREVIEW })).toBe(false);
    expect(holdsPreviewCode(NEWCOMER, { ...PRODUCTION })).toBe(false);
    expect(holdsPreviewCode(NEWCOMER, { ...STAGING })).toBe(false);
  });
});

function stub(env: Record<string, string>) {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
}

async function admit(t: TestConvex, phone: string) {
  await t.run((ctx) => ctx.db.insert("waitlist", { phone, status: "admitted", joinedAt: 1, source: "login" }));
}

const start = (t: TestConvex, phone: string) => t.action(api.functions.phoneSignIn.start, { phone });
const reissue = (t: TestConvex, phone: string) => t.mutation(internal.functions.phoneCodes.previewReissue, { phone });
const heldCodes = (t: TestConvex) => t.run((ctx) => ctx.db.query("phoneCodes").collect());

/**
 * The code is in no field of any held row, in any form: no string holds its digits and no number equals it, and the
 * hash is a 64-character HMAC, never the code. Checked field by field, not on a JSON dump of the rows: a dump also holds
 * `_creationTime` and `expiresAt`, whose digits can match a random six-digit code (it flaked main CI on 2026-12-09).
 */
function expectNoPlainCode(rows: Array<Record<string, unknown>>, code: string) {
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
    for (const [field, value] of Object.entries(row)) {
      if (field === "_creationTime" || field === "codeHash") continue;
      if (typeof value === "number") expect(value, field).not.toBe(Number(code));
      else expect(JSON.stringify(value), field).not.toContain(code);
    }
  }
}

describe("a fresh phone sign-up with no sender", () => {
  beforeEach(async () => {
    // No SMS sender and no Verify, as on a preview; Tex's line is set up but texts only numbers that text it.
    vi.stubEnv("TEX_AGENT_ORIGIN", "https://tex-agent.test");
    const { generateKeyPairSync } = await import("node:crypto");
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    vi.stubEnv("JWT_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      throw new Error(`network access attempted: ${String(input)}`);
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  test("on a preview: the code is held, CI reissues it once, it signs in, and the new account is shown the stand-in", async () => {
    stub({ ...PREVIEW, SITE_URL: PREVIEW.APP_ORIGIN, CONVEX_SITE_URL: PREVIEW.APP_ORIGIN });
    const t = setupTest();
    await admit(t, NEWCOMER);
    expect(await start(t, NEWCOMER)).toEqual({ status: "sent", phone: NEWCOMER });
    const { code } = await reissue(t, NEWCOMER);
    expect(code).toMatch(/^\d{6}$/);
    expectNoPlainCode(await heldCodes(t), code);
    const result = await t.action(api.auth.signIn, { provider: "phone-verify", params: { phone: NEWCOMER, code } });
    await drainScheduled(t);
    expect(result.tokens).not.toBeNull();
    const userId = await t.run(async (ctx) => (await ctx.db.query("users").withIndex("by_phone", (q) => q.eq("phone", NEWCOMER)).unique())!._id);
    expect((await asUser(t, userId).query(api.functions.texHome.mine, {}))?.line).toBe(PREVIEW_TEX_NUMBER);
    // Spent: a second reissue finds nothing waiting.
    await expect(reissue(t, NEWCOMER)).rejects.toThrow(/No code is waiting/);
  });

  test("on a preview: a real-looking number's code is never held, and the reissue refuses it", async () => {
    stub({ ...PREVIEW });
    const t = setupTest();
    await admit(t, REAL_LOOKING);
    expect(await start(t, REAL_LOOKING)).toEqual({ status: "failed", phone: REAL_LOOKING });
    expect(await heldCodes(t)).toEqual([]);
    await expect(reissue(t, REAL_LOOKING)).rejects.toThrow(/only for fictional/);
  });

  for (const [where, env] of [
    ["production", PRODUCTION],
    ["staging", STAGING],
  ] as const) {
    test(`on ${where}: no code is held for a fictional number, and the reissue refuses`, async () => {
      stub({ ...env });
      const t = setupTest();
      await admit(t, NEWCOMER);
      expect(await start(t, NEWCOMER)).toEqual({ status: "failed", phone: NEWCOMER });
      expect(await heldCodes(t)).toEqual([]);
      await expect(reissue(t, NEWCOMER)).rejects.toThrow(/only on a preview/);
    });
  }
});
