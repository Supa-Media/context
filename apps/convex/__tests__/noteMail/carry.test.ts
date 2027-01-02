// An ordinary connection's join carried to the note's own workspace object (`joinMailbox` `carry`, SUPA-93,
// 2027-01-02; the gateway's half is `apps/mcp/src/mail/joins.js`). Proves: a carry adds nothing; it hands
// back the caller's own join and marks only an ordinary one moved; a moved row holds its name for nobody; a live
// holder still refuses it; and a job's join is never carried.
//
// Sabotage: `carry` ignored → the first two fail; the `movedAt` check dropped from `joins` → "holds its name for
// nobody" fails; `isPlain` answering true → "a job's join" fails.
import { describe, expect, test } from "vitest";
import { gatewayPost } from "../fixtures.helpers";
import { ACCESS_A, ACCESS_A_SIBLING, ACCESS_B, bodyOf, token, twoConnectedTenants } from "../controlPlane/fixtures.helpers";

type T = Awaited<ReturnType<typeof twoConnectedTenants>>["t"];
type Answer = { mailbox?: { mailboxId: string; plain?: true; moved?: true }; error?: string; free?: true };

const post = async (t: T, path: string, body: Record<string, unknown>) => (await bodyOf(await gatewayPost(t, path, body))) as Answer;
const join = (t: T, accessToken: string, body: Record<string, unknown>) => post(t, "/gateway/mail/join", { accessToken, ...body });
const rows = (t: T) => t.run((ctx) => ctx.db.query("noteMailboxes").collect());

describe("carrying a join to the note's object", () => {
  test("a name nobody holds answers free, and nothing is added", async () => {
    const { t, aliceWs } = await twoConnectedTenants();
    const at = { workspaceId: aliceWs, path: "n.md", name: "builder", carry: "look" };
    expect(await join(t, ACCESS_A, at)).toEqual({ free: true });
    expect(await rows(t)).toEqual([]);
    // Every check a join makes is made: another tenant, no connection, Tex's own name, a job.
    for (const [who, change] of [[ACCESS_B, {}], [token("nobody"), {}], [ACCESS_A, { name: "tex" }], [ACCESS_A, { jobId: "job_12345678" }]] as const) {
      expect(await join(t, who, { ...at, ...change })).toEqual({ error: "refused" });
    }
  });

  test("the caller's own join is handed back, and once marked moved holds its name for nobody", async () => {
    const { t, aliceWs } = await twoConnectedTenants();
    const at = { workspaceId: aliceWs, path: "n.md", name: "builder" };
    const first = (await join(t, ACCESS_A, at)).mailbox!;
    expect(first).toMatchObject({ plain: true });
    for (const carry of ["look", "moved"]) expect(await join(t, ACCESS_A_SIBLING, { ...at, carry })).toEqual({ error: "name_taken" });
    for (let time = 0; time < 2; time += 1) expect((await join(t, ACCESS_A, { ...at, carry: "look" })).mailbox).toEqual(first);
    expect((await join(t, ACCESS_A, { ...at, carry: "moved" })).mailbox).toEqual({ ...first, moved: true });
    // Only the id's workspace from here on: no name held, nothing to leave, and a later join is a new one.
    expect((await post(t, "/gateway/mail/get", { accessToken: ACCESS_A, mailboxId: first.mailboxId })).mailbox).toEqual({ ...first, moved: true });
    expect((await post(t, "/gateway/mail/get", { accessToken: ACCESS_A_SIBLING, mailboxId: first.mailboxId })).mailbox).toBeNull();
    for (const who of [ACCESS_A, ACCESS_A_SIBLING]) expect(await join(t, who, { ...at, carry: "look" })).toEqual({ free: true });
    expect(await post(t, "/gateway/mail/leave", { accessToken: ACCESS_A, ...at })).toEqual({ left: [] });
    const again = (await join(t, ACCESS_A, { ...at, jobId: "job_12345678", readThrough: "2026-05-01T00:00:00.000Z" })).mailbox!;
    expect(again.mailboxId).not.toBe(first.mailboxId);
    expect(again).toMatchObject({ readThrough: "2026-05-01T00:00:00.000Z" });
    expect(await rows(t)).toHaveLength(2);
  });

  test("a job's join is handed back as it is, never moved", async () => {
    const { t, aliceWs } = await twoConnectedTenants();
    const at = { workspaceId: aliceWs, path: "n.md", name: "runner" };
    await join(t, ACCESS_A, { ...at, jobId: "job_12345678" });
    const answer = await join(t, ACCESS_A, { ...at, carry: "moved" });
    expect(answer.mailbox).toBeDefined();
    expect(answer.mailbox).not.toHaveProperty("moved");
    expect(answer.mailbox).not.toHaveProperty("plain");
  });
});
