/**
 * The comment email digest's send (`POST /gateway/comments/email`, `functions/commentEmail.ts`): a workspace object
 * names an account, the control plane finds the address, and only for a live member with a verified address. Fake
 * values only.
 *
 * Sabotage: drop the membership lookup in `recipient` → "only a member" fails; make `claim` always true → "a daily
 * fence" fails; drop the `Idempotency-Key` header in `accountMail.ts` → "the object's key goes to Resend" fails; drop
 * the `invalid_idempotent_request` branch → "a key Resend already sent under" fails.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { addMember, createUser, createWorkspace, gatewayPost, setupTest } from "./fixtures.helpers";
import { DAILY_LIMIT } from "../functions/commentEmail";

type Sent = { to: string; subject: string; text: string; from: string; headers?: Record<string, string> };

function stubResend(sent: Sent[]) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://api.resend.com/")) {
      sent.push(JSON.parse(String(init?.body ?? "{}")) as Sent);
      return new Response(JSON.stringify({ id: "msg-fake" }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  });
  process.env.RESEND_API_KEY = "test-resend-key-not-a-real-one";
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.RESEND_API_KEY;
});

const mail = { subject: "2 comments on Plan", text: "New comments for you:\n\nPlan\n  @kim: look", unsubscribe: "https://gateway.example.test/comments/email?l=fake.token" };

describe("the comment email", () => {
  test("goes only to a live member, at their verified address, with one-click unsubscribe", async () => {
    const t = setupTest();
    const sent: Sent[] = [];
    stubResend(sent);
    const owner = await createUser(t, "owner@example.invalid");
    const member = await createUser(t, "member@example.invalid");
    const outsider = await createUser(t, "outsider@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "team-fake");
    await addMember(t, workspaceId, member, "member");

    const answer = await (await gatewayPost(t, "/gateway/comments/email", { workspaceId, userId: member, ...mail })).json();
    expect(answer.ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("member@example.invalid");
    expect(sent[0].subject).toBe("2 comments on Plan");
    expect(sent[0].headers).toEqual({ "List-Unsubscribe": `<${mail.unsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });

    // Not a member here: nothing is sent, whatever the caller names.
    expect(await (await gatewayPost(t, "/gateway/comments/email", { workspaceId, userId: outsider, ...mail })).json()).toEqual({ ok: false, reason: "no_recipient" });
    expect(await (await gatewayPost(t, "/gateway/comments/email", { workspaceId, userId: "not-an-id", ...mail })).json()).toEqual({ ok: false, reason: "no_recipient" });
    // No footer link, no email.
    expect(await (await gatewayPost(t, "/gateway/comments/email", { workspaceId, userId: member, ...mail, unsubscribe: "javascript:alert(1)" })).json()).toEqual({ ok: false, reason: "invalid" });
    expect(sent).toHaveLength(1);
    // Behind the gateway's secret.
    expect((await gatewayPost(t, "/gateway/comments/email", { workspaceId, userId: member, ...mail }, { secret: "wrong-secret-0000000000" })).status).toBe(401);
  });

  test("without a subject it sends nothing and answers the member's zone", async () => {
    const t = setupTest();
    const sent: Sent[] = [];
    stubResend(sent);
    const owner = await createUser(t, "owner@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "team-fake");
    const answer = await (await gatewayPost(t, "/gateway/comments/email", { workspaceId, userId: owner })).json();
    expect(answer.ok).toBe(true);
    expect(typeof answer.timeZone).toBe("string");
    expect(sent).toHaveLength(0);
  });

  test("a daily fence per member per workspace, whatever the object's clock says", async () => {
    const t = setupTest();
    const sent: Sent[] = [];
    stubResend(sent);
    const owner = await createUser(t, "owner@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "team-fake");
    for (let i = 0; i < DAILY_LIMIT; i++) await gatewayPost(t, "/gateway/comments/email", { workspaceId, userId: owner, ...mail });
    expect(await (await gatewayPost(t, "/gateway/comments/email", { workspaceId, userId: owner, ...mail })).json()).toEqual({ ok: false, reason: "daily_limit" });
    expect(sent).toHaveLength(DAILY_LIMIT);
  });

  test("the object's key goes to Resend as its Idempotency-Key, and a key Resend already sent under answers ok", async () => {
    const t = setupTest();
    const seen: Array<string | null> = [];
    let answer: Response = new Response(JSON.stringify({ id: "msg-fake" }), { status: 200 });
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!url.startsWith("https://api.resend.com/")) return new Response("not found", { status: 404 });
      seen.push(new Headers(init?.headers).get("Idempotency-Key"));
      return answer;
    });
    process.env.RESEND_API_KEY = "test-resend-key-not-a-real-one";
    const owner = await createUser(t, "owner@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "team-fake");
    const key = `comment-email/${"a".repeat(64)}`;

    expect((await (await gatewayPost(t, "/gateway/comments/email", { workspaceId, userId: owner, ...mail, idempotencyKey: key })).json()).ok).toBe(true);
    expect(seen).toEqual([key]);
    // Without one, none is sent (an older object), and the email still goes.
    expect((await (await gatewayPost(t, "/gateway/comments/email", { workspaceId, userId: owner, ...mail })).json()).ok).toBe(true);
    expect(seen).toEqual([key, null]);
    // A key not shaped like the object's is refused, and nothing goes to Resend.
    expect(await (await gatewayPost(t, "/gateway/comments/email", { workspaceId, userId: owner, ...mail, idempotencyKey: "x\r\nBcc: y" })).json()).toEqual({ ok: false, reason: "invalid" });
    expect(seen).toHaveLength(2);
    // Resend refuses the key because this retry's words differ: the key's email already went, so the object hears ok.
    answer = new Response(JSON.stringify({ name: "invalid_idempotent_request" }), { status: 409 });
    expect((await (await gatewayPost(t, "/gateway/comments/email", { workspaceId, userId: owner, ...mail, idempotencyKey: key })).json()).ok).toBe(true);
    // Any other refusal is still a failure the object retries.
    answer = new Response(JSON.stringify({ name: "concurrent_idempotent_requests" }), { status: 409 });
    expect(await (await gatewayPost(t, "/gateway/comments/email", { workspaceId, userId: owner, ...mail, idempotencyKey: key })).json()).toEqual({ ok: false, reason: "send_failed" });
  });
});
