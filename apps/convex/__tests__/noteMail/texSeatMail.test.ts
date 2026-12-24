import { describe, expect, test } from "vitest";
import { addMember, createUser, createWorkspace, gatewayPost, setupTest, TEST_GATEWAY_SECRET } from "../fixtures.helpers";
import { bodyOf, registerClient, seedConnectedClient, token } from "../controlPlane/fixtures.helpers";
import { TEXTS_CLIENT_ID } from "../../functions/textLinks";

/**
 * SUPA-254: an ask to an executive assistant position Tex holds wakes that person's Tex
 * (`functions/noteMail.ts` `askTexSeatMail`), asked by the workspace object behind the gateway's secret.
 */

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const GATEWAY_SECRET = TEST_GATEWAY_SECRET;
const FULL = ["context:read", "context:write", "context:private"];
const TEX = token("sayo_texts");
const PATH = "inbox/mail/direct/pos-12--pos-20.md";
const SINCE = Date.parse("2026-12-24T20:06:00.000Z");

type T = ReturnType<typeof setupTest>;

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
  return (JSON.parse(await response.text()) as { runs: Array<{ workspaceId: string; path: string; mailboxId: string }> }).runs;
}

async function world({ texts = true } = {}) {
  const t = setupTest();
  const sayo = await createUser(t, "sayo@example.invalid");
  const sayoWs = await createWorkspace(t, sayo, "sayoko", { kind: "personal" });
  const seyi = await createUser(t, "seyi@example.invalid");
  const team = await createWorkspace(t, seyi, "supa", { kind: "shared" });
  await addMember(t, team, sayo, "editor", seyi);
  await registerClient(t, TEXTS_CLIENT_ID);
  if (texts) await seedConnectedClient(t, { workspaceId: sayoWs, userId: sayo, clientId: TEXTS_CLIENT_ID, accessToken: TEX, scopes: FULL });
  return { t, sayo, sayoWs, team };
}

describe("an ask to a Tex-held executive assistant seat", () => {
  test("gives the owner's Tex a mailbox on the note, reading from before the ask, and keeps one run", async () => {
    const { t, sayo, sayoWs, team } = await world();
    const first = await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: sayo, since: SINCE });
    expect(first.body.owner).toBe(sayoWs);
    expect(first.body.mailboxId).toMatch(/^mb_[a-z0-9]{8,32}$/);
    await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: sayo, since: SINCE + 1000 });
    const runs = await claim(t, sayoWs);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ workspaceId: team, path: PATH, mailboxId: first.body.mailboxId });
    const box = (await bodyOf(await gatewayPost(t, "/gateway/mail/get", { accessToken: TEX, mailboxId: first.body.mailboxId }))) as { mailbox: { path: string; name: string; readThrough?: string } | null };
    expect(box.mailbox).toMatchObject({ path: PATH, name: "tex" });
    expect(Date.parse(box.mailbox?.readThrough ?? "")).toBe(SINCE - 1);
  });

  test("a person who is no member of the workspace, one with no Tex, or a call without the gateway's secret wakes nothing", async () => {
    const { t, sayo, team } = await world();
    const outsider = await createUser(t, "outsider@example.invalid");
    await createWorkspace(t, outsider, "outside", { kind: "personal" });
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: outsider, since: SINCE })).body.owner).toBeNull();
    expect((await seatAsk(t, { workspaceId: team, path: PATH, seatOwner: sayo, since: SINCE }, null)).status).toBe(401);
    const none = await world({ texts: false });
    expect((await seatAsk(none.t, { workspaceId: none.team, path: PATH, owner: none.sayo, since: SINCE })).body.owner).toBeNull();
  });
});
