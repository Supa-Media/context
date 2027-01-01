/**
 * TEX READS ITS SETUP IN THE PIN, WHOEVER THE PERSON IS, AND NOTHING ELSE THERE
 * (`functions/lib/texSetupRead.ts`; owner, 2026-11-02: "peoples tex should always have access to the production note").
 *
 * A person who reaches `@context-lc` through the pin alone reads it as a guest, where the staff-only `team` setup is
 * hidden, so Tex ran on its built-in words for them, and for every group chat. `/gateway/binding` with `setupRead`
 * answers a Tex client's token for the pin. What that read may see is the pin's object's to say
 * (`apps/mcp/src/workspaceStore/setupRules.js`, `apps/mcp/test/setupRulesMembers.test.mjs`).
 *
 * Claims: an AI client's token and any workspace but the pin get no binding at all.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. `openStorageBinding` skipping the client check. → "an AI client's token gets no setup read" fails.
 *  2. `openStorageBinding` skipping the pin check. → "no workspace but the pin" fails.
 *
 * Every value here is fake. This repository is public.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { asUser, gatewayPost, seedStorageBinding } from "./fixtures.helpers";
import { registerClient, seedConnectedClient, token } from "./controlPlane/fixtures.helpers";
import { migrate, pinnedWorld, setRow, type PinnedWorld } from "./pinnedReaders.helpers";
import { saveNote } from "./saveNote.helpers";

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const SETUP = "ai/production/texting-assistant.md";
const SKILL = "ai/production/skills/onboarding.md";
const HELPER = "ai/agents/codex.md";
const BESIDE = "ai/results/scores.md";
const TEX_TOKEN = token("setup_tex");
const GROUP_TOKEN = token("setup_grp");
const APP_TOKEN = token("setup_app");

async function world(): Promise<PinnedWorld & { tessOwn: string }> {
  const w = await pinnedWorld();
  const staff = asUser(w.t, w.staff);
  for (const path of [SETUP, SKILL, HELPER, BESIDE]) {
    await saveNote(staff, { workspaceId: w.pinned, path, text: `# ${path}\n` });
  }
  // The staff folder is members-only `team`, as `ai/` is in production.
  await setRow(w, "ai", "team");
  await migrate(w);
  const tessOwn = (await w.t.run(async (ctx) => (await ctx.db.query("workspaces").withIndex("by_slug", (q) => q.eq("slug", "tess")).unique())!._id)) as string;
  const tessOwnId = tessOwn as never;
  await seedStorageBinding(w.t, { workspaceId: tessOwnId, boundBy: w.tess, bucket: "tess-own-bucket" });
  for (const clientId of ["context_texts", "context_heartbeat", "mcp_client_setup_app"]) await registerClient(w.t, clientId);
  await seedConnectedClient(w.t, { workspaceId: tessOwnId, userId: w.tess, clientId: "context_texts", accessToken: TEX_TOKEN, scopes: ["context:read", "context:write"] });
  await seedConnectedClient(w.t, { workspaceId: tessOwnId, userId: w.tess, clientId: "context_heartbeat", accessToken: GROUP_TOKEN, scopes: ["context:read"] });
  await seedConnectedClient(w.t, { workspaceId: tessOwnId, userId: w.tess, clientId: "mcp_client_setup_app", accessToken: APP_TOKEN, scopes: ["context:read", "context:write"] });
  return { ...w, tessOwn };
}

async function binding(w: PinnedWorld, accessToken: string, workspaceId: string, setupRead: boolean) {
  return (await (
    await gatewayPost(w.t, "/gateway/binding", { accessToken, expectedWorkspaceId: workspaceId, ...(setupRead ? { setupRead: true } : {}) })
  ).json()) as { binding: { workspaceId: string } | null };
}

describe("Tex's setup read of the pin", () => {
  test("a Tex client opens the pin for a person who is not a member, and is sent no rules to read it by", async () => {
    const w = await world();
    for (const accessToken of [TEX_TOKEN, GROUP_TOKEN]) {
      const opened = await binding(w, accessToken, w.pinned, true);
      expect(opened.binding?.workspaceId).toBe(w.pinned);
      expect(opened).not.toHaveProperty("privacy");
    }
  });

  test("an AI client's token gets no setup read", async () => {
    const w = await world();
    expect((await binding(w, APP_TOKEN, w.pinned, true)).binding).toBeNull();
  });

  test("no workspace but the pin is opened by a setup read", async () => {
    const w = await world();
    expect((await binding(w, TEX_TOKEN, w.tessOwn, true)).binding).toBeNull();
    // And the same token's ordinary read of its own workspace still works.
    expect((await binding(w, TEX_TOKEN, w.tessOwn, false)).binding?.workspaceId).toBe(w.tessOwn);
  });
});
