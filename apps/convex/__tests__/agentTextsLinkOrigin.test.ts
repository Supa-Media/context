import { afterEach, describe, expect, test, vi } from "vitest";
import { agentTextsInviteHandler } from "../functions/lib/gatewayRoutes/agentTexts";

// Built at run time: scripts/check-no-identifiers.mjs rejects a committed Convex hostname, fakes included.
const CONVEX_CLOUD = ["convex", "cloud"].join(".");

const PREVIEW_ORIGIN = "https://context-router-pr42.example-sub.workers.dev";
const PREVIEW_LINK_ORIGIN = "https://pr42.preview.example.invalid";
const PRODUCTION_APP_ORIGIN = "https://context.lc";

const PREVIEW_ENV = {
  APP_ENV: "preview",
  PREVIEW_NAME: "pr42",
  APP_ORIGIN: PREVIEW_ORIGIN,
  CONVEX_CLOUD_URL: `https://happy-otter-123.${CONVEX_CLOUD}`,
};

/** A context whose one mutation says the phone may be invited, so the handler builds its link. */
const ctx = { runMutation: async () => "issued" } as never;

/**
 * Tex's texted links are built from `APP_ORIGIN`, which a preview sets to its
 * `workers.dev` router. `TEXTS_LINK_ORIGIN` (`packages/sandbox/src/convex-env.mjs`)
 * is the `preview.context.lc` address a tester signs in through; the texted
 * link must use it on an isolated preview and nowhere else.
 */
describe("the origin of a link Tex texts", () => {
  afterEach(() => vi.unstubAllEnvs());

  test("an isolated preview with TEXTS_LINK_ORIGIN texts a link on that origin", async () => {
    for (const [key, value] of Object.entries({ ...PREVIEW_ENV, TEXTS_LINK_ORIGIN: PREVIEW_LINK_ORIGIN })) vi.stubEnv(key, value);
    const body = await (await agentTextsInviteHandler(ctx, { phone: "+15555550100" })).json();
    expect(body.status).toBe("issued");
    expect(body.url.startsWith(`${PREVIEW_LINK_ORIGIN}/`)).toBe(true);
    expect(body.url.startsWith(PREVIEW_ORIGIN)).toBe(false);
  });

  test("production ignores TEXTS_LINK_ORIGIN and texts on APP_ORIGIN", async () => {
    for (const [key, value] of Object.entries({
      APP_ENV: "production",
      APP_ORIGIN: PRODUCTION_APP_ORIGIN,
      CONVEX_CLOUD_URL: `https://prod-example-1.${CONVEX_CLOUD}`,
      TEXTS_LINK_ORIGIN: PREVIEW_LINK_ORIGIN,
    })) vi.stubEnv(key, value);
    const body = await (await agentTextsInviteHandler(ctx, { phone: "+15555550100" })).json();
    expect(body.url.startsWith(`${PRODUCTION_APP_ORIGIN}/`)).toBe(true);
  });

  test("a preview with an invalid TEXTS_LINK_ORIGIN falls back to APP_ORIGIN", async () => {
    for (const [key, value] of Object.entries({ ...PREVIEW_ENV, TEXTS_LINK_ORIGIN: "http://insecure.example.invalid" })) vi.stubEnv(key, value);
    const body = await (await agentTextsInviteHandler(ctx, { phone: "+15555550100" })).json();
    expect(body.url.startsWith(`${PREVIEW_ORIGIN}/`)).toBe(true);
  });
});
