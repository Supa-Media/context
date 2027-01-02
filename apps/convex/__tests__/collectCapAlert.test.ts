/**
 * A collect link nearing its cap tells its creator once (forms cut A2b,
 * `functions/collectCapAlert.ts`). The link's object counts the answers and says
 * once that it is nearly full (`apps/mcp/test/shareTokensInObjects.test.mjs`);
 * `collectCap.test.ts` shows a submission passing that on. Here, what is then
 * mailed, with Resend's endpoint stubbed.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import { reachesNearCap } from "../functions/lib/collectLimits";
import { createUser, createWorkspace, setupTest } from "./fixtures.helpers";

type Sent = { to: string; subject: string; text: string };

async function fixture() {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "nora");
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
  const near = { workspaceId, sharedBy: owner as string, path: "website/serve-sign-up.md", taken: 8, cap: 10 };
  return { t, owner, workspaceId, near, sent };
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

  test("tells its creator, with counts and never an answer", async () => {
    const f = await fixture();
    await f.t.action(internal.functions.collectCapAlert.deliver, f.near);
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0].to).toBe("owner@example.invalid");
    expect(f.sent[0].subject).toContain("8 of 10");
    expect(f.sent[0].text).toContain("website/serve-sign-up.md");
    const audit = await f.t.run((ctx) =>
      ctx.db.query("auditEvents").filter((q) => q.eq(q.field("action"), "form.collect.near_cap")).collect(),
    );
    expect(audit).toHaveLength(1);
  });

  test("a creator who has left the workspace is not mailed, nor a name that is nobody's", async () => {
    const f = await fixture();
    await f.t.action(internal.functions.collectCapAlert.deliver, { ...f.near, sharedBy: "nobody" });
    await f.t.run(async (ctx) => {
      const rows = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace_user", (q) => q.eq("workspaceId", f.workspaceId).eq("userId", f.owner))
        .collect();
      for (const row of rows) await ctx.db.delete(row._id);
    });
    await f.t.action(internal.functions.collectCapAlert.deliver, f.near);
    expect(f.sent).toHaveLength(0);
  });
});
