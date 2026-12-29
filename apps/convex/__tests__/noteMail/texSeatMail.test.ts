import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import { addMember, createUser, createWorkspace, gatewayPost, setupTest, TEST_GATEWAY_SECRET } from "../fixtures.helpers";
import { bodyOf, registerClient, removeMembership, seedConnectedClient, token } from "../controlPlane/fixtures.helpers";
import { hashToken } from "../../functions/lib/crypto";
import { TEXTS_CLIENT_ID } from "../../functions/textLinks";

/**
 * SUPA-254: an ask to an executive assistant position Tex holds wakes that person's Tex (`functions/noteMail.ts`
 * `seatAsk`), asked by the workspace object behind the gateway's secret. The run is bounded (Torvalds's review of #1796):
 * a seat mailbox and a seat run of its own, claimed with a token of its own (`lib/controlPlane/seatRunGrants.ts`) that
 * reaches the one shared workspace at the team tier and answers only the asks it names.
 *
 * ## Sabotage record (applied, these tests run, the named test seen failing, reverted)
 * - `claimTexMailRuns` minting a seat run through `keepTextsGrantForUser`: "claimed with a bounded token" fails (the
 *   token reaches the personal workspace with `context:private`).
 * - `seatRunRole` keeping `owner`: "an owner of the shared workspace is read as an editor" fails.
 * - `seatAsk` taking the person's "tex" by name as its mailbox (`isTexBox` for `isSeatBox`): "a seat ask while a by-name
 *   run waits" fails, the two sharing one run.
 * - `liveSeatAsks` without the membership read: "a writer who has left" fails.
 * - `earlierTextsToken` without its `seatRun` check: "the seat token is never a live grant" fails.
 */

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const GATEWAY_SECRET = TEST_GATEWAY_SECRET;
const FULL = ["context:read", "context:write", "context:private"];
const TEX = token("mira_texts");
const CLAUDE = token("mira_claude");
const PATH = "inbox/mail/direct/pos-12--pos-20.md";
const SINCE = Date.parse("2026-12-24T20:06:00.000Z");
const AT = "2026-12-24T20:06:00.000Z";

type T = ReturnType<typeof setupTest>;
type Seat = { workspaceId: string; path: string; mailboxId: string; asks: Array<{ at: string; from: string }> };
type Session = {
  clientId: string;
  scopes: string[];
  defaultWorkspaceId: string;
  workspaces: Array<{ workspaceId: string; role: string; kind: string; grantedNames?: string[] }>;
  seatRun?: Seat;
};

async function seatAsk(t: T, body: Record<string, unknown>, secret: string | null = GATEWAY_SECRET) {
  const response = await t.fetch("/gateway/mail/tex", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(secret === null ? {} : { Authorization: `Bearer ${secret}` }) },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: JSON.parse(await response.text()) as { owner: string | null; mailboxId?: string } };
}

async function claim(t: T, owner: string) {
  const response = await t.fetch("/agent-texts/mail-runs/due", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
    body: JSON.stringify({ owner }),
  });
  return (JSON.parse(await response.text()) as { runs: Array<{ workspaceId: string; path: string; mailboxId: string; accessToken: string }> }).runs;
}

async function sessionOf(t: T, accessToken: string) {
  return ((await bodyOf(await gatewayPost(t, "/gateway/session", { accessToken }))) as { session: Session | null }).session;
}

async function readClearance(t: T, accessToken: string, expectedWorkspaceId: string) {
  return await t.query(internal.functions.nodesGateway.readClearance, { hashedAccessToken: await hashToken(accessToken), expectedWorkspaceId });
}

async function world({ texts = true, miraRole = "editor" as "editor" | "owner" | "member" } = {}) {
  const t = setupTest();
  const mira = await createUser(t, "mira@example.invalid");
  const miraWs = await createWorkspace(t, mira, "mirako", { kind: "personal" });
  const jon = await createUser(t, "jon@example.invalid");
  await createWorkspace(t, jon, "jonyi", { kind: "personal" });
  const team = await createWorkspace(t, jon, "supa", { kind: "shared" });
  await addMember(t, team, mira, miraRole, jon);
  await registerClient(t, TEXTS_CLIENT_ID);
  await registerClient(t, "mcp_claude");
  if (texts) await seedConnectedClient(t, { workspaceId: miraWs, userId: mira, clientId: TEXTS_CLIENT_ID, accessToken: TEX, scopes: FULL });
  await seedConnectedClient(t, { workspaceId: miraWs, userId: mira, clientId: "mcp_claude", accessToken: CLAUDE, scopes: FULL });
  // Jon's bot asks Mira's assistant seat: the line is Jon's, as the bot's card owner.
  const asks = (writer: string = jon, at = AT, from = "steve-jobs") => [{ at, from, writer }];
  return { t, mira, miraWs, jon, team, asks };
}

describe("an ask to a Tex-held executive assistant seat", () => {
  test("gives the owner's Tex a seat mailbox of its own, reading from before the ask, and keeps one run", async () => {
    const { t, mira, miraWs, jon, team, asks } = await world();
    const first = await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks() });
    expect(first.body.owner).toBe(miraWs);
    expect(first.body.mailboxId).toMatch(/^mb_[a-z0-9]{8,32}$/);
    const second = await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE + 1000, asks: asks(undefined, "2026-12-24T20:06:01.000Z", "grok-bot") });
    expect(second.body.mailboxId).toBe(first.body.mailboxId);
    const runs = await claim(t, miraWs);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ workspaceId: team, path: PATH, mailboxId: first.body.mailboxId });
    // The run's own token reads its seat mailbox, marked as a seat's.
    const box = (await bodyOf(await gatewayPost(t, "/gateway/mail/get", { accessToken: runs[0]!.accessToken, mailboxId: first.body.mailboxId }))) as { mailbox: { path: string; name: string; readThrough?: string; seat?: true } | null };
    expect(box.mailbox).toMatchObject({ path: PATH, name: "tex", seat: true });
    expect(Date.parse(box.mailbox?.readThrough ?? "")).toBe(SINCE - 1);
    // Both asks waiting together are the one run's.
    expect((await sessionOf(t, runs[0]!.accessToken))?.seatRun?.asks).toEqual([
      { at: AT, from: "steve-jobs", writer: jon },
      { at: "2026-12-24T20:06:01.000Z", from: "grok-bot", writer: jon },
    ]);
  });

  test("the run is claimed with a bounded token: the shared workspace alone, at the team tier, never private", async () => {
    const { t, mira, miraWs, jon, team, asks } = await world();
    const woke = await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks() });
    const [run] = await claim(t, miraWs);
    const session = await sessionOf(t, run!.accessToken);
    expect(session).toMatchObject({ clientId: TEXTS_CLIENT_ID, defaultWorkspaceId: team });
    expect(session?.scopes).not.toContain("context:private");
    expect(session?.workspaces).toEqual([{ workspaceId: team, slug: "supa", role: "editor", kind: "shared", grantedNames: [] }]);
    expect(session?.seatRun).toEqual({ workspaceId: team, path: PATH, mailboxId: woke.body.mailboxId, asks: [{ at: AT, from: "steve-jobs", writer: jon }], person: ["mirako"] });
    // Reads: the team tier in the shared workspace, nothing at all in the personal one.
    expect(await readClearance(t, run!.accessToken, team)).toMatchObject({ scope: "team", names: [] });
    expect(await readClearance(t, run!.accessToken, miraWs)).toBeNull();
    // The person's own texting grant is untouched: its token still reaches everything it did, private included.
    const own = await sessionOf(t, TEX);
    expect(own?.defaultWorkspaceId).toBe(miraWs);
    expect(own?.scopes).toContain("context:private");
    expect(await readClearance(t, TEX, miraWs)).toMatchObject({ scope: "private" });
  });

  test("claiming a seat run writes an audit row naming who asked and the note", async () => {
    const { t, mira, miraWs, jon, team, asks } = await world();
    await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks() });
    const before = await t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter((row) => row.action === "tex.seat_run.claimed").length);
    expect(before).toBe(0);
    const runs = await claim(t, miraWs);
    expect(runs).toHaveLength(1);
    const rows = await t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter((row) => row.action === "tex.seat_run.claimed"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ workspaceId: team, actorUserId: mira, paths: [PATH], details: { askedBy: jon, asks: 1 } });
  });

  test("an owner of the shared workspace is read as an editor there, so a private note stays shut", async () => {
    const { t, mira, miraWs, team, asks } = await world({ miraRole: "owner" });
    await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks() });
    const [run] = await claim(t, miraWs);
    expect((await sessionOf(t, run!.accessToken))?.workspaces[0]?.role).toBe("editor");
    expect(await readClearance(t, run!.accessToken, team)).toMatchObject({ scope: "team" });
    expect(await readClearance(t, CLAUDE, team)).toMatchObject({ scope: "private" });
  });

  test("the seat token is never a live grant: no join, no leave, no wake, no other mailbox", async () => {
    const { t, mira, miraWs, jon, team, asks } = await world();
    const woke = await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks() });
    const [run] = await claim(t, miraWs);
    const seat = run!.accessToken;
    expect(await bodyOf(await gatewayPost(t, "/gateway/mail/join", { accessToken: seat, workspaceId: team, path: "elsewhere.md", name: "tex" }))).toMatchObject({ error: "refused" });
    expect(await bodyOf(await gatewayPost(t, "/gateway/mail/join", { accessToken: seat, workspaceId: miraWs, path: PATH, name: "tex" }))).toMatchObject({ error: "refused" });
    expect(((await bodyOf(await gatewayPost(t, "/gateway/mail/tex", { accessToken: seat, workspaceId: team, path: PATH, mailboxId: woke.body.mailboxId }))) as { owner: unknown }).owner).toBeNull();
    // Its own person's "tex" by name on the note is not its mailbox.
    const byName = (await bodyOf(await gatewayPost(t, "/gateway/mail/join", { accessToken: TEX, workspaceId: team, path: PATH, name: "tex" }))) as { mailbox: { mailboxId: string } };
    expect(byName.mailbox.mailboxId).not.toBe(woke.body.mailboxId);
    expect(((await bodyOf(await gatewayPost(t, "/gateway/mail/get", { accessToken: seat, mailboxId: byName.mailbox.mailboxId }))) as { mailbox: unknown }).mailbox).toBeNull();
  });

  test("a seat ask while a by-name run waits keeps a bounded run of its own, and so does the reverse order", async () => {
    for (const order of ["by-name first", "seat first"] as const) {
      const { t, mira, miraWs, jon, team, asks } = await world();
      const joined = (await bodyOf(await gatewayPost(t, "/gateway/mail/join", { accessToken: TEX, workspaceId: team, path: PATH, name: "tex" }))) as { mailbox: { mailboxId: string } };
      const byName = async () => ((await bodyOf(await gatewayPost(t, "/gateway/mail/tex", { accessToken: CLAUDE, workspaceId: team, path: PATH, mailboxId: joined.mailbox.mailboxId }))) as { owner: string | null }).owner;
      const seat = async () => (await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks() })).body.mailboxId;
      let seatBox: string | undefined;
      if (order === "by-name first") {
        expect(await byName()).toBe(miraWs);
        seatBox = await seat();
      } else {
        seatBox = await seat();
        expect(await byName()).toBe(miraWs);
      }
      expect(seatBox).not.toBe(joined.mailbox.mailboxId);
      const runs = await claim(t, miraWs);
      expect(runs.map((run) => run.mailboxId).sort(), order).toEqual([joined.mailbox.mailboxId, seatBox].sort());
      const seatRun = runs.find((run) => run.mailboxId === seatBox)!;
      const nameRun = runs.find((run) => run.mailboxId === joined.mailbox.mailboxId)!;
      const bounded = await sessionOf(t, seatRun.accessToken);
      expect(bounded?.workspaces.map((each) => each.workspaceId), order).toEqual([team]);
      expect(bounded?.scopes, order).not.toContain("context:private");
      expect(bounded?.seatRun?.mailboxId, order).toBe(seatBox);
      // The by-name run is the person's own Tex in mail, as before, and carries no seat.
      const full = await sessionOf(t, nameRun.accessToken);
      expect(full?.seatRun, order).toBeUndefined();
      expect(full?.defaultWorkspaceId, order).toBe(miraWs);
    }
  });

  test("a writer who has left the workspace counts for nothing, at the wake and at the claim", async () => {
    const { t, mira, miraWs, jon, team, asks } = await world();
    const lefty = await createUser(t, "lefty@example.invalid");
    await addMember(t, team, lefty, "member", jon);
    await removeMembership(t, team, lefty);
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks(lefty) })).body.owner).toBeNull();
    // Woken by two writers; one leaves before the run is claimed, and only the other's ask is the run's.
    const stays = await createUser(t, "stays@example.invalid");
    await addMember(t, team, stays, "member", jon);
    await addMember(t, team, lefty, "member", jon);
    const both = [...asks(stays, AT, "@stays"), ...asks(lefty, "2026-12-24T20:07:00.000Z", "@lefty")];
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: both })).body.owner).toBe(miraWs);
    await removeMembership(t, team, lefty);
    const [run] = await claim(t, miraWs);
    expect((await sessionOf(t, run!.accessToken))?.seatRun?.asks).toEqual([{ at: AT, from: "@stays", writer: stays }]);
    // And when every writer has left, the run gets no token at all.
    await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks(stays, "2026-12-24T20:08:00.000Z", "@stays") });
    await removeMembership(t, team, stays);
    expect(await claim(t, miraWs)).toEqual([]);
  });

  test("the person leaving the shared workspace ends the token on its next call", async () => {
    const { t, mira, miraWs, jon, team, asks } = await world();
    await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks() });
    const [run] = await claim(t, miraWs);
    expect(await sessionOf(t, run!.accessToken)).not.toBeNull();
    await removeMembership(t, team, mira);
    expect(await sessionOf(t, run!.accessToken)).toBeNull();
    expect(await readClearance(t, run!.accessToken, team)).toBeNull();
  });

  test("an outsider's seat, a person with no Tex, a personal workspace, a call without the secret, or no ask wake nothing", async () => {
    const { t, mira, miraWs, jon, team, asks } = await world();
    const outsider = await createUser(t, "outsider@example.invalid");
    await createWorkspace(t, outsider, "outside", { kind: "personal" });
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: outsider, since: SINCE, asks: asks() })).body.owner).toBeNull();
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks() }, null)).status).toBe(401);
    expect((await seatAsk(t, { workspaceId: miraWs, path: PATH, seatOwner: mira, since: SINCE, asks: asks(mira) })).body.owner).toBeNull();
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: [] })).body.owner).toBeNull();
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE })).body.owner).toBeNull();
    // Tex's own line never counts as an ask.
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: [{ at: AT, from: "tex", writer: mira }] })).body.owner).toBeNull();
    // The seat path itself, `seatOwner` and all, for a person who has no texting grant.
    const none = await world({ texts: false });
    const noTex = await seatAsk(none.t, { workspaceId: none.team, path: PATH, seatOwner: none.mira, since: SINCE, asks: none.asks() });
    expect(noTex.status).toBe(200);
    expect(noTex.body.owner).toBeNull();
    expect(await claim(none.t, none.miraWs)).toEqual([]);
  });
});

describe("a seat run's follow-up (Torvalds's review of #1796, cde43f98)", () => {
  test("carries each ask's original writer and follow-up count to the next run's token", async () => {
    const { t, mira, miraWs, jon, team } = await world();
    const followUp = [{ at: AT, from: "steve-jobs", writer: jon, attempt: 1 }];
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: followUp })).body.owner).toBe(miraWs);
    const [run] = await claim(t, miraWs);
    expect((await sessionOf(t, run!.accessToken))?.seatRun?.asks).toEqual([{ at: AT, from: "steve-jobs", writer: jon, attempt: 1 }]);
  });

  test("is refused when the original asker left the workspace, while the same ask under the seat owner would be kept", async () => {
    const { t, mira, miraWs, jon, team } = await world();
    const stays = await createUser(t, "stays@example.invalid");
    await addMember(t, team, stays, "member", jon);
    await removeMembership(t, team, stays);
    // The follow-up names the original asker: refused.
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: [{ at: AT, from: "@stays", writer: stays, attempt: 1 }] })).body.owner).toBeNull();
    expect(await claim(t, miraWs)).toHaveLength(0);
    // Under the seat owner, as the old follow-up did, it would be kept: the check is the writer's.
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: [{ at: AT, from: "@stays", writer: mira, attempt: 1 }] })).body.owner).toBe(miraWs);
  });

  test("an asker who leaves after the follow-up is kept is refused at the claim", async () => {
    const { t, mira, miraWs, jon, team } = await world();
    const stays = await createUser(t, "stays@example.invalid");
    await addMember(t, team, stays, "member", jon);
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: [{ at: AT, from: "@stays", writer: stays, attempt: 1 }] })).body.owner).toBe(miraWs);
    await removeMembership(t, team, stays);
    expect(await claim(t, miraWs)).toHaveLength(0);
  });

  test("a follow-up merging into a waiting run never lowers an ask's follow-up count", async () => {
    const { t, mira, miraWs, jon, team } = await world();
    await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: [{ at: AT, from: "steve-jobs", writer: jon, attempt: 2 }] });
    await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: [{ at: AT, from: "steve-jobs", writer: jon }] });
    const [run] = await claim(t, miraWs);
    expect((await sessionOf(t, run!.accessToken))?.seatRun?.asks).toEqual([{ at: AT, from: "steve-jobs", writer: jon, attempt: 2 }]);
  });

  test("a retried hand-over after its run was claimed starts no second run, so Tex cannot answer twice", async () => {
    const { t, mira, miraWs, jon, team, asks } = await world();
    const first = await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks(), handover: "handover-0001" });
    expect(first.body.owner).toBe(miraWs);
    expect(await claim(t, miraWs)).toHaveLength(1);
    // The first answer was lost or the object stopped before recording it: the same hand-over is sent again.
    const again = await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks(), handover: "handover-0001" });
    expect(again.body.owner).toBe(miraWs);
    expect(again.body.mailboxId).toBe(first.body.mailboxId);
    expect(await claim(t, miraWs)).toEqual([]);
    const rows = await t.run(async (ctx) => await ctx.db.query("texMailRuns").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "claimed", seat: { asks: [{ at: AT, from: "steve-jobs", writer: jon }], handovers: ["handover-0001"] } });
  });

  test("a new hand-over with an earlier ask and a new ask adds only the new ask to the next run", async () => {
    const { t, mira, miraWs, jon, team, asks } = await world();
    await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks(), handover: "handover-0001" });
    expect(await claim(t, miraWs)).toHaveLength(1);
    const next = await seatAsk(t, {
      workspaceId: team,
      path: PATH,
      seatOwner: mira,
      since: SINCE,
      asks: [...asks(), ...asks(mira, "2026-12-24T20:07:00.000Z", "@mira")],
      handover: "handover-0002",
    });
    expect(next.body.owner).toBe(miraWs);
    const [run] = await claim(t, miraWs);
    expect((await sessionOf(t, run!.accessToken))?.seatRun?.asks).toEqual([{ at: "2026-12-24T20:07:00.000Z", from: "@mira", writer: mira }]);
  });

  test("a higher follow-up count still starts its own run after the earlier run was claimed", async () => {
    const { t, mira, miraWs, jon, team } = await world();
    await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: [{ at: AT, from: "steve-jobs", writer: jon }], handover: "handover-0001" });
    expect(await claim(t, miraWs)).toHaveLength(1);
    // A follow-up carries no hand-over id.
    const followUp = await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: [{ at: AT, from: "steve-jobs", writer: jon, attempt: 1 }] });
    expect(followUp.body.owner).toBe(miraWs);
    const [run] = await claim(t, miraWs);
    expect((await sessionOf(t, run!.accessToken))?.seatRun?.asks).toEqual([{ at: AT, from: "steve-jobs", writer: jon, attempt: 1 }]);
  });

  test("a follow-up for untried asks past the answer batch starts its own run at the same count", async () => {
    const { t, mira, miraWs, jon, team } = await world();
    const at = (minute: number) => `2026-12-24T20:${String(minute).padStart(2, "0")}:00.000Z`;
    const batch = Array.from({ length: 7 }, (_, i) => ({ at: at(6 + i), from: "steve-jobs", writer: jon }));
    // The first run's token carries all seven asks, but a seat run answers at most five; the last two wait for follow-up.
    await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: batch, handover: "handover-0001" });
    const [first] = await claim(t, miraWs);
    expect((await sessionOf(t, first!.accessToken))?.seatRun?.asks).toHaveLength(7);
    // `mailRunDoor.js` `followUpSeatRun` re-sends the two left over at attempt 0 and no hand-over id.
    const followUp = await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: batch.slice(5) });
    expect(followUp.body.owner).toBe(miraWs);
    const [second] = await claim(t, miraWs);
    expect((await sessionOf(t, second!.accessToken))?.seatRun?.asks).toEqual(batch.slice(5));
  });

  test("a follow-up after a run stopped early carries its untried asks and retried asks into a new run", async () => {
    const { t, mira, miraWs, jon, team } = await world();
    const at = (minute: number) => `2026-12-24T20:${String(minute).padStart(2, "0")}:00.000Z`;
    const batch = [
      { at: at(6), from: "steve-jobs", writer: jon },
      { at: at(7), from: "grok-bot", writer: jon },
      { at: at(8), from: "helper", writer: jon },
    ];
    await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: batch, handover: "handover-0001" });
    expect(await claim(t, miraWs)).toHaveLength(1);
    // One ask was tried and not answered (count raised); two were never tried (count unchanged).
    const again = [{ ...batch[0]!, attempt: 1 }, batch[1]!, batch[2]!];
    const followUp = await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: again });
    expect(followUp.body.owner).toBe(miraWs);
    const [second] = await claim(t, miraWs);
    expect((await sessionOf(t, second!.accessToken))?.seatRun?.asks).toEqual(again);
  });
});

async function shareNote(t: T, team: string, jon: string, recipientKind: "name" | "anyone", recipient: string) {
  await t.run(async (ctx) => {
    await ctx.db.insert("noteShares", {
      workspaceId: team as never,
      entryPath: PATH,
      recipientKind,
      recipient,
      createdBy: jon as never,
      token: (recipientKind + recipient).padEnd(64, "0").slice(0, 64),
      status: "active",
      titleInPreview: true,
      createdAt: Date.now(),
    });
  });
}

describe("a seat run and a note shared outside the workspace", () => {
  test("a note shared by name with someone outside the workspace starts no seat run at the wake", async () => {
    const { t, mira, jon, team, asks } = await world();
    await shareNote(t, team, jon, "name", "casey");
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks() })).body.owner).toBeNull();
  });

  test("a note shared by link starts no seat run at the wake", async () => {
    const { t, mira, jon, team, asks } = await world();
    await shareNote(t, team, jon, "anyone", "");
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks() })).body.owner).toBeNull();
  });

  test("a note shared by name with someone outside the workspace starts no seat run at the claim", async () => {
    const { t, mira, miraWs, jon, team, asks } = await world();
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks() })).body.owner).toBe(miraWs);
    await shareNote(t, team, jon, "name", "casey");
    expect(await claim(t, miraWs)).toHaveLength(0);
  });

  test("a note shared by link starts no seat run at the claim", async () => {
    const { t, mira, miraWs, jon, team, asks } = await world();
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks() })).body.owner).toBe(miraWs);
    await shareNote(t, team, jon, "anyone", "");
    expect(await claim(t, miraWs)).toHaveLength(0);
  });
});

  test("a workspace whose tree copy has stopped starts no seat run", async () => {
    const { t, mira, jon, team, asks } = await world();
    const { putOnObject, stopTreeCopy } = await import("../treeCopyStop.helpers");
    await putOnObject(t, team);
    await stopTreeCopy(t);
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: mira, since: SINCE, asks: asks() })).body.owner).toBeNull();
    void jon;
  });
