/**
 * A collect link nearing its cap tells its creator once (forms cut A2b,
 * `functions/collectCapAlert.ts`). Driven through `spendCollectSlot`, the one
 * mutation every public submission spends through, with Resend's endpoint
 * stubbed so what would be mailed is read back here.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { reachesNearCap } from "../functions/lib/collectLimits";
import { createUser, createWorkspace, drainScheduled, setupTest, type TestConvex } from "./fixtures.helpers";

type Sent = { to: string; subject: string; text: string };

async function fixture(cap: number) {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "nora");
  const shareId = await t.run((ctx) =>
    ctx.db.insert("noteShares", {
      workspaceId,
      entryPath: "website/serve-sign-up.md",
      recipientKind: "anyone",
      recipient: "",
      createdBy: owner,
      token: "collect-token-for-tests-only",
      status: "active",
      mode: "collect",
      collectCap: cap,
      titleInPreview: true,
      createdAt: Date.now(),
    }),
  );
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).startsWith("https://api.resend.com/")) {
      const body = JSON.parse(String(init?.body)) as Sent;
      sent.push({ to: body.to, subject: body.subject, text: body.text });
      return new Response("{}", { status: 200 });
    }
    return new Response("not found", { status: 404 });
  });
  process.env.RESEND_API_KEY = "test-resend-key-not-a-real-one";
  return { t, owner, workspaceId, shareId, sent };
}

async function spend(t: TestConvex, shareId: Id<"noteShares">, times: number): Promise<boolean[]> {
  const out: boolean[] = [];
  for (let i = 0; i < times; i += 1) {
    out.push(await t.mutation(internal.functions.collect.spendCollectSlot, { shareId }));
  }
  await drainScheduled(t);
  return out;
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.RESEND_API_KEY;
});

describe("a collect link nearing its cap", () => {
  test("80% is the line, rounded up", () => {
    expect(reachesNearCap(399, 500)).toBe(false);
    expect(reachesNearCap(400, 500)).toBe(true);
    expect(reachesNearCap(0, 1)).toBe(false);
    expect(reachesNearCap(1, 1)).toBe(true);
    expect(reachesNearCap(7, 9)).toBe(false);
    expect(reachesNearCap(8, 9)).toBe(true);
  });

  test("tells its creator once, with counts and never an answer", async () => {
    const f = await fixture(10);
    await spend(f.t, f.shareId, 7);
    expect(f.sent).toHaveLength(0);

    await spend(f.t, f.shareId, 1);
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0].to).toBe("owner@example.invalid");
    expect(f.sent[0].subject).toContain("8 of 10");
    expect(f.sent[0].text).toContain("website/serve-sign-up.md");

    // Past the line and up to the cap: no second mail.
    const rest = await spend(f.t, f.shareId, 3);
    expect(rest).toEqual([true, true, false]);
    expect(f.sent).toHaveLength(1);

    const audit = await f.t.run((ctx) =>
      ctx.db.query("auditEvents").filter((q) => q.eq(q.field("action"), "form.collect.near_cap")).collect(),
    );
    expect(audit).toHaveLength(1);
  });

  test("a creator who has left the workspace is not mailed", async () => {
    const f = await fixture(5);
    await f.t.run(async (ctx) => {
      const rows = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace_user", (q) => q.eq("workspaceId", f.workspaceId).eq("userId", f.owner))
        .collect();
      for (const row of rows) await ctx.db.delete(row._id);
    });
    await spend(f.t, f.shareId, 4);
    expect(f.sent).toHaveLength(0);
    // Still marked, so it does not fire later for somebody else.
    const row = await f.t.run((ctx) => ctx.db.get(f.shareId));
    expect(row?.collectNearCapAt).toBeTypeOf("number");
  });
});
