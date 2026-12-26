// Seat runs (SUPA-254) have their own daily limit per person, 50, apart from the person's own 500 a day, so asks to the
// seat can never use up the person's own Tex (Torvalds's review of #1796, 25d5a567). Made-up people only.
import { describe, expect, test } from "vitest";
import type { Id } from "../../_generated/dataModel";
import { addMember, createUser, createWorkspace, gatewayPost, setupTest, TEST_GATEWAY_SECRET } from "../fixtures.helpers";
import { registerClient, seedConnectedClient, token } from "../controlPlane/fixtures.helpers";
import { TEXTS_CLIENT_ID } from "../../functions/textLinks";
import { BUILTIN_FEATURE } from "../../functions/builtinModel";
import { SEAT_RUNS_PER_DAY, utcDay } from "../../functions/lib/jev/meter";

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const FULL = ["context:read", "context:write", "context:private"];
const TEX = token("mira_texts");
const PATH = "inbox/mail/direct/pos-12--pos-20.md";
const AT = "2026-12-24T20:06:00.000Z";

type T = ReturnType<typeof setupTest>;

async function world() {
  const t = setupTest();
  const mira = await createUser(t, "mira@example.invalid");
  const miraWs = await createWorkspace(t, mira, "mirako", { kind: "personal" });
  const jon = await createUser(t, "jon@example.invalid");
  await createWorkspace(t, jon, "jonyi", { kind: "personal" });
  const team = await createWorkspace(t, jon, "supa", { kind: "shared" });
  await addMember(t, team, mira, "editor", jon);
  await registerClient(t, TEXTS_CLIENT_ID);
  await seedConnectedClient(t, { workspaceId: miraWs, userId: mira, clientId: TEXTS_CLIENT_ID, accessToken: TEX, scopes: FULL });
  await t.fetch("/gateway/mail/tex", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TEST_GATEWAY_SECRET}` },
    body: JSON.stringify({ workspaceId: team, path: PATH, seatOwner: mira, since: Date.parse(AT), asks: [{ at: AT, from: "steve-jobs", writer: jon }] }),
  });
  const claimed = await t.fetch("/agent-texts/mail-runs/due", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
    body: JSON.stringify({ owner: miraWs }),
  });
  const runs = (JSON.parse(await claimed.text()) as { runs: Array<{ accessToken: string }> }).runs;
  return { t, miraWs, team, seatToken: runs[0]!.accessToken };
}

async function ask(t: T, accessToken: string) {
  const response = await gatewayPost(t, "/gateway/builtin-model", { accessToken, expectedWorkspaceId: null });
  return (JSON.parse(await response.text()) as { verdict: unknown }).verdict;
}

async function usage(t: T, workspaceId: Id<"workspaces">) {
  return await t.run((ctx) =>
    ctx.db
      .query("jevUsage")
      .withIndex("by_day_feature_workspace", (q) => q.eq("day", utcDay(Date.now())).eq("feature", BUILTIN_FEATURE).eq("workspaceId", workspaceId))
      .unique(),
  );
}

describe("seat runs and the person's daily cap", () => {
  test("the limit is 50 a day", () => {
    expect(SEAT_RUNS_PER_DAY).toBe(50);
  });

  test("seat runs stop at 50 a day, are counted apart on the person's workspace, and the person's own Tex turn still succeeds", async () => {
    const { t, miraWs, team, seatToken } = await world();
    expect(seatToken).toBeTruthy();
    for (let n = 1; n <= SEAT_RUNS_PER_DAY; n++) {
      expect(await ask(t, seatToken), `seat run ${n}`).toEqual({ allowed: true, remaining: SEAT_RUNS_PER_DAY - n });
    }
    // (a) the 51st seat run of the day is refused.
    expect(await ask(t, seatToken)).toEqual({ allowed: false, reason: "daily_cap" });
    const personal = await usage(t, miraWs);
    expect(personal?.seat).toBe(SEAT_RUNS_PER_DAY);
    expect(personal?.calls ?? 0).toBe(0);
    // Charged to the person's own workspace, not the shared one.
    expect(await usage(t, team)).toBeNull();

    // (b) after the seat-run limit, the person's own Tex turn still succeeds, on their own 500.
    expect(await ask(t, TEX)).toEqual({ allowed: true, remaining: 499 });
    expect((await usage(t, miraWs))?.calls).toBe(1);
  });

  test("the person's own turns never use up the seat-run limit", async () => {
    const { t, miraWs, seatToken } = await world();
    for (let n = 0; n < 3; n++) expect(await ask(t, TEX)).toMatchObject({ allowed: true });
    expect(await ask(t, seatToken)).toEqual({ allowed: true, remaining: SEAT_RUNS_PER_DAY - 1 });
    const row = await usage(t, miraWs);
    expect(row?.calls).toBe(3);
    expect(row?.seat).toBe(1);
  });
});
