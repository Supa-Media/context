import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { INVITE_CONFIRM_FLAG } from "../functions/lib/invitations/texAsk";
import { turnOnFlagFor } from "./featureFlags.helpers";
import { asUser, createUser, createWorkspace, setupTest } from "./fixtures.helpers";

/**
 * AN INVITATION TELLS TEX, SO TEX CAN ASK THE INVITED PERSON ONCE WHETHER THEY WANT TO JOIN
 * (SUPA-202; Seyi, 2026-12-09, Steve Jobs's brief `projects/tex-workspace-invite-confirm/brief.md` in @supa).
 *
 * Context's half: `inviteMember` schedules one `invite` signal for the invitee (`lib/invitations/texAsk.ts`), only
 * when `tex.invite-confirm` is on for them and they text Tex, never for a phone invitation, and the inviter's answer
 * is `null` in every case. Tex's half (the text and the yes or no) is in Tex's own repository.
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-12-09).
 *
 *   `inviteMemberWithId` not calling `tellTexOfInvitation`   → "the flag on … tells Tex" fails
 *   `tellTexOfInvitation` skipping the flag check           → "with the flag off" fails
 *   `tellTexOfInvitation` skipping the phone-link check     → "someone who does not text Tex" fails
 */

vi.setConfig({ testTimeout: 20_000 });

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const PHONE = "+15555550142";

type T = ReturnType<typeof setupTest>;

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: JSON.parse(await response.text()) as Record<string, unknown> };
}

/** Ada (`@ada-inv`) texts Tex; Bo owns a shared workspace. */
async function world(t: T, { texting = true }: { texting?: boolean } = {}) {
  vi.stubEnv("AGENT_WORKER_SECRET", AGENT_SECRET);
  const ada = await createUser(t, "ada-inv@example.invalid");
  await createWorkspace(t, ada, "ada-inv", { kind: "personal" });
  if (texting) {
    const { code } = await asUser(t, ada).action(api.functions.textLinks.startPhoneLink, { phone: PHONE });
    await agentPost(t, "/agent-texts/link", { phone: PHONE, code });
    expect((await agentPost(t, "/agent-texts/session", { phone: PHONE })).body.status).toBe("linked");
  }
  const bo = await createUser(t, "bo-inv@example.invalid");
  await createWorkspace(t, bo, "bo-inv", { kind: "personal" });
  const team = await createWorkspace(t, bo, "bo-team-inv", { kind: "shared", displayName: "Bo's Team" });
  return { ada, bo, team };
}

/** The invite signals queued for Tex (`lib/texCheckIn.ts`), by person. */
async function inviteSignals(t: T): Promise<string[]> {
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return jobs
    .filter((job) => job.name.includes("texCheckIns"))
    .map((job) => (job.args[0] as { signal: { signal: string; userId: string; timeZone: string } }).signal)
    .filter((signal) => signal.signal === "invite")
    .map((signal) => signal.userId);
}

async function invite(t: T, bo: Id<"users">, team: Id<"workspaces">, invitee: string) {
  return await asUser(t, bo).mutation(api.functions.invitations.inviteMember, { workspaceId: team, invitee, role: "member" });
}

describe("an invitation to someone who texts Tex", () => {
  test("with the flag on for them, tells Tex their id and nothing else, and the inviter still gets null", async () => {
    const t = setupTest();
    const { ada, bo, team } = await world(t);
    await turnOnFlagFor(t, INVITE_CONFIRM_FLAG, ada);
    expect(await invite(t, bo, team, "@ada-inv")).toBeNull();
    expect(await inviteSignals(t)).toEqual([ada]);
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const sent = jobs.filter((job) => job.name.includes("texCheckIns")).map((job) => job.args[0] as { signal: Record<string, unknown> });
    // Only an id, a zone, a code and one random opaque invitation id cross (`lib/texCheckIn.ts`): never the workspace, the inviter or the row id.
    expect(Object.keys(sent[0].signal).sort()).toEqual(["invitationId", "signal", "timeZone", "userId"]);
    const id = (sent[0].signal as { invitationId: string }).invitationId;
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  test("two invitations to the same person each carry their own id, and neither id is derived from the other", async () => {
    const t = setupTest();
    const { ada, bo, team } = await world(t);
    await turnOnFlagFor(t, INVITE_CONFIRM_FLAG, ada);
    await invite(t, bo, team, "@ada-inv");
    await invite(t, bo, team, "@ada-inv");
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const ids = jobs
      .filter((job) => job.name.includes("texCheckIns"))
      .map((job) => (job.args[0] as { signal: { signal: string; invitationId?: string } }).signal)
      .filter((s) => s.signal === "invite")
      .map((s) => s.invitationId);
    expect(ids.length).toBe(2);
    expect(new Set(ids).size).toBe(2);
  });

  test("with the flag off, tells Tex nothing", async () => {
    const t = setupTest();
    const { bo, team } = await world(t);
    await t.run((ctx) => ctx.db.insert("featureFlags", { flagId: INVITE_CONFIRM_FLAG, mode: "off", updatedAt: 0, updatedBy: bo }));
    expect(await invite(t, bo, team, "@ada-inv")).toBeNull();
    expect(await inviteSignals(t)).toEqual([]);
  });

  test("someone who does not text Tex is left alone, and the inviter's answer is the same", async () => {
    const t = setupTest();
    const { ada, bo, team } = await world(t, { texting: false });
    await turnOnFlagFor(t, INVITE_CONFIRM_FLAG, ada);
    expect(await invite(t, bo, team, "@ada-inv")).toBeNull();
    expect(await inviteSignals(t)).toEqual([]);
  });

  test("a name nobody has tells Tex nothing and answers the same null", async () => {
    const t = setupTest();
    const { ada, bo, team } = await world(t);
    await turnOnFlagFor(t, INVITE_CONFIRM_FLAG, ada);
    expect(await invite(t, bo, team, "@nobody-here-inv")).toBeNull();
    expect(await inviteSignals(t)).toEqual([]);
  });
});

describe("the invite baseline (counts only)", () => {
  test("counts pending invitations, those to people who text Tex, and those older than a day", async () => {
    const t = setupTest();
    const { bo, team } = await world(t);
    const cy = await createUser(t, "cy-inv@example.invalid");
    await createWorkspace(t, cy, "cy-inv", { kind: "personal" });
    await invite(t, bo, team, "@ada-inv");
    await invite(t, bo, team, "@cy-inv");
    await invite(t, bo, team, "@nobody-here-inv");
    const fresh = await t.query(internal.functions.invitations.texInviteBaseline, {});
    expect(fresh).toEqual({ pending: 3, toTexters: 1, toTextersOlderThanDay: 0, capped: false });

    // Make every invitation two days old: only Ada's counts as an unanswered texter's.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("workspaceInvitations").collect()) {
        await ctx.db.patch(row._id, { createdAt: row.createdAt - 2 * 24 * 60 * 60 * 1000 });
      }
    });
    const old = await t.query(internal.functions.invitations.texInviteBaseline, {});
    expect(old).toEqual({ pending: 3, toTexters: 1, toTextersOlderThanDay: 1, capped: false });
    expect(Object.keys(old).sort()).toEqual(["capped", "pending", "toTexters", "toTextersOlderThanDay"]);
  });
});
