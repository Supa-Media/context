// An ordinary connection's join carried to the note's own workspace object (`joinMailbox` `carry`, SUPA-93,
// 2027-01-02; the gateway's half is `apps/mcp/src/mail/joins.js`). Proves: a carry adds nothing; it marks only the
// caller's own ordinary join moved and hands it back as often as asked; a moved row holds its name for nobody; a live
// holder still refuses it; and a job's join is never carried.
//
// Sabotage: `carry` ignored → the first two fail; the `movedAt` skip dropped from the holders → "holds its name for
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
    const at = { workspaceId: aliceWs, path: "n.md", name: "builder", carry: true };
    expect(await join(t, ACCESS_A, at)).toEqual({ free: true });
    expect(await rows(t)).toEqual([]);
    // Every check a join makes is made: another tenant, no connection, Tex's own name, a job.
    for (const [who, change] of [[ACCESS_B, {}], [token("nobody"), {}], [ACCESS_A, { name: "tex" }], [ACCESS_A, { jobId: "job_12345678" }]] as const) {
      expect(await join(t, who, { ...at, ...change })).toEqual({ error: "refused" });
    }
  });

  test("the caller's own join is marked moved, handed back each time, and holds its name for nobody", async () => {
    const { t, aliceWs } = await twoConnectedTenants();
    const at = { workspaceId: aliceWs, path: "n.md", name: "builder" };
    const first = (await join(t, ACCESS_A, at)).mailbox!;
    expect(first).toMatchObject({ plain: true });
    expect(await join(t, ACCESS_A_SIBLING, { ...at, carry: true })).toEqual({ error: "name_taken" });
    for (let time = 0; time < 2; time += 1) expect((await join(t, ACCESS_A, { ...at, carry: true })).mailbox).toEqual({ ...first, moved: true });
    expect((await post(t, "/gateway/mail/get", { accessToken: ACCESS_A, mailboxId: first.mailboxId })).mailbox).toEqual({ ...first, moved: true });
    expect(await join(t, ACCESS_A_SIBLING, { ...at, carry: true })).toEqual({ free: true });
    expect(await rows(t)).toHaveLength(1);
    // Joined here again (an older gateway, or as a job): this row is the join once more.
    expect((await join(t, ACCESS_A, at)).mailbox).toEqual(first);
    expect(await join(t, ACCESS_A_SIBLING, { ...at, carry: true })).toEqual({ error: "name_taken" });
  });

  test("a job's join is handed back as it is, never moved", async () => {
    const { t, aliceWs } = await twoConnectedTenants();
    const at = { workspaceId: aliceWs, path: "n.md", name: "runner" };
    await join(t, ACCESS_A, { ...at, jobId: "job_12345678" });
    const answer = await join(t, ACCESS_A, { ...at, carry: true });
    expect(answer.mailbox).toBeDefined();
    expect(answer.mailbox).not.toHaveProperty("moved");
    expect(answer.mailbox).not.toHaveProperty("plain");
  });
});
