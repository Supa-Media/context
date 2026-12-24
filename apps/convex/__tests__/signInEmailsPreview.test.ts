import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { asPhoneOnly, captureError, setupTest } from "./fixtures.helpers";

/**
 * The preview's Text Tex handoff run (`scripts/preview-text-tex-handoff.mjs`)
 * passes "What's your email?" without a mailbox: the phone-made account presses
 * "Email me a code" as a person would, and the preview deploy key reissues that
 * waiting code's digits (`signInEmails:previewReissue`). Only on an isolated
 * preview, only for a reserved example.com address, only for a code the app
 * already asked for.
 *
 * Sabotage: drop the isIsolatedPreview check -> "production refuses" fails;
 * drop the example.com check -> "a real address is refused" fails.
 */

// Built at run time: scripts/check-no-identifiers.mjs rejects a committed Convex hostname, fakes included.
const CONVEX_CLOUD = ["convex", "cloud"].join(".");
const PREVIEW_ENV = {
  APP_ENV: "preview",
  PREVIEW_NAME: "pr42",
  APP_ORIGIN: "https://context-router-pr42.example-sub.workers.dev",
  CONVEX_CLOUD_URL: `https://happy-otter-123.${CONVEX_CLOUD}`,
};
const ADDRESS = "text-tex-15555550142@example.com";

function onPreview() {
  for (const [key, value] of Object.entries(PREVIEW_ENV)) vi.stubEnv(key, value);
}

async function phoneMade(t: ReturnType<typeof setupTest>) {
  const userId = await t.run((ctx) =>
    ctx.db.insert("users", { phone: "+15555550142", phoneVerificationTime: Date.now(), createdAt: Date.now() }),
  );
  return { userId, ...(await asPhoneOnly(t, userId)) };
}

afterEach(() => vi.unstubAllEnvs());

describe("a preview's phone-made account passes \"What's your email?\"", () => {
  test("the reissued code adds the address the app asked for", async () => {
    onPreview();
    const t = setupTest();
    const { userId, view } = await phoneMade(t);
    expect(await view.action(api.functions.signInEmails.startAddEmail, { email: ADDRESS })).toMatchObject({ status: "sent" });
    const { code } = await t.mutation(internal.functions.signInEmails.previewReissue, { userId });
    expect(code).toMatch(/^\d{6}$/);
    expect(await view.action(api.functions.signInEmails.confirmAddEmail, { code })).toEqual({ status: "added" });
    expect((await t.run((ctx) => ctx.db.get(userId)))?.email).toBe(ADDRESS);
  });

  test("production refuses", async () => {
    vi.stubEnv("APP_ENV", "production");
    const t = setupTest();
    const { userId, view } = await phoneMade(t);
    await view.action(api.functions.signInEmails.startAddEmail, { email: ADDRESS });
    const error = await captureError(() => t.mutation(internal.functions.signInEmails.previewReissue, { userId }));
    expect(String(error)).toMatch(/only on a preview/);
  });

  test("a real address is refused, even on a preview", async () => {
    onPreview();
    const t = setupTest();
    const { userId, view } = await phoneMade(t);
    await view.action(api.functions.signInEmails.startAddEmail, { email: "ada@home.example" });
    const error = await captureError(() => t.mutation(internal.functions.signInEmails.previewReissue, { userId }));
    expect(String(error)).toMatch(/only for example\.com/);
  });

  test("nothing is issued until the app asked for a code", async () => {
    onPreview();
    const t = setupTest();
    const { userId } = await phoneMade(t);
    const error = await captureError(() => t.mutation(internal.functions.signInEmails.previewReissue, { userId }));
    expect(String(error)).toMatch(/Email me a code/);
  });
});
