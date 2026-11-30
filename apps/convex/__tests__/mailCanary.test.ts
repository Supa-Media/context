import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import { setupTest } from "./fixtures.helpers";
import { CANARY_SUBJECT_PREFIX, canaryToken } from "../functions/mailCanary";
import { sendAccountMailResult } from "../functions/lib/accountMail";

/**
 * THE TEST ACCOUNT'S MAIL CHECK (2026-11-30).
 *
 * Codes stopped reaching the test inbox and nothing noticed, because account
 * mail swallowed Resend's answer. What must hold: a refusal says why, by
 * Resend's error name and never its body; the check mails only the test
 * account, answers without its address (the workflow's log is public), sends
 * nothing on a deployment without one (a preview), and its token can never be
 * read as a six-digit code by the inbox's code reader.
 */

const TEST_INBOX = "cuj@example.test";

type Sent = { url: string; body?: { to: string; subject: string; text: string } };
let sent: Sent[];
let reply: () => Response;

beforeEach(() => {
  sent = [];
  reply = () => new Response(JSON.stringify({ id: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c" }), { status: 200 });
  vi.stubEnv("RESEND_API_KEY", "re_test_not_real");
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
    sent.push({ url, body: init?.body === undefined ? undefined : JSON.parse(init.body) });
    return reply();
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("account mail says why Resend refused it", () => {
  test("a documented error name is kept, the body is not", async () => {
    reply = () =>
      new Response(JSON.stringify({ name: "daily_quota_exceeded", message: `quota for ${TEST_INBOX}` }), { status: 429 });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const result = await sendAccountMailResult("email_proof_code", { to: TEST_INBOX, subject: "s", text: "t" });
    expect(result).toEqual({ ok: false, status: 429, reason: "daily_quota_exceeded" });
    const lines = log.mock.calls.map((call) => String(call[0])).join("\n");
    expect(lines).toContain("daily_quota_exceeded");
    expect(lines).not.toContain(TEST_INBOX);
    log.mockRestore();
  });

  test("an undocumented name or a body that is not JSON is `other`", async () => {
    reply = () => new Response(JSON.stringify({ name: `bounced ${TEST_INBOX}` }), { status: 422 });
    expect(await sendAccountMailResult("e", { to: TEST_INBOX, subject: "s", text: "t" })).toEqual({
      ok: false,
      status: 422,
      reason: "other",
    });
    reply = () => new Response("<html>bad gateway</html>", { status: 502 });
    expect(await sendAccountMailResult("e", { to: TEST_INBOX, subject: "s", text: "t" })).toEqual({
      ok: false,
      status: 502,
      reason: "other",
    });
  });

  test("an accepted send carries Resend's id", async () => {
    expect(await sendAccountMailResult("e", { to: TEST_INBOX, subject: "s", text: "t" })).toEqual({
      ok: true,
      status: 200,
      id: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c",
    });
  });

  test("no key sends nothing", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    expect(await sendAccountMailResult("e", { to: TEST_INBOX, subject: "s", text: "t" })).toEqual({
      ok: false,
      reason: "resend_unconfigured",
    });
    expect(sent).toEqual([]);
  });
});

describe("the mail check", () => {
  test("mails the test account only, and answers without its address", async () => {
    vi.stubEnv("TEST_ACCOUNT_EMAIL", TEST_INBOX);
    const t = setupTest();
    const answer = await t.action(internal.functions.mailCanary.send, {});
    expect(answer.sent).toBe(true);
    expect(answer.id).toBe("4ef9a417-02e9-4d39-ad75-9611e0fcc33c");
    expect(JSON.stringify(answer)).not.toContain(TEST_INBOX);
    expect(sent).toHaveLength(1);
    expect(sent[0].body?.to).toBe(TEST_INBOX);
    expect(sent[0].body?.subject).toBe(`${CANARY_SUBJECT_PREFIX} ${answer.token}`);
  });

  test("sends nothing where there is no test account, as on a preview", async () => {
    vi.stubEnv("TEST_ACCOUNT_EMAIL", "");
    const t = setupTest();
    expect(await t.action(internal.functions.mailCanary.send, {})).toEqual({ sent: false, reason: "no_test_account" });
    expect(sent).toEqual([]);
  });

  test("a refused send is reported with Resend's reason", async () => {
    vi.stubEnv("TEST_ACCOUNT_EMAIL", TEST_INBOX);
    reply = () => new Response(JSON.stringify({ name: "invalid_from_address" }), { status: 422 });
    const t = setupTest();
    const answer = await t.action(internal.functions.mailCanary.send, {});
    expect(answer).toMatchObject({ sent: false, status: 422, reason: "invalid_from_address" });
  });

  test("the token holds no digits, so it never reads as a code", () => {
    for (let i = 0; i < 200; i++) expect(canaryToken()).toMatch(/^[a-z]{12}$/);
    expect(`${CANARY_SUBJECT_PREFIX} ${canaryToken()}`).not.toMatch(/\d/);
  });

  test("delivery reads Resend's last event, and only a known one", async () => {
    const t = setupTest();
    reply = () => new Response(JSON.stringify({ last_event: "suppressed", to: [TEST_INBOX] }), { status: 200 });
    expect(await t.action(internal.functions.mailCanary.delivery, { id: "abc-123" })).toEqual({ lastEvent: "suppressed" });
    expect(sent[0].url).toBe("https://api.resend.com/emails/abc-123");
    reply = () => new Response(JSON.stringify({ last_event: TEST_INBOX }), { status: 200 });
    expect(await t.action(internal.functions.mailCanary.delivery, { id: "abc-123" })).toEqual({ lastEvent: "other" });
  });

  test("delivery says when the key cannot read emails back, and refuses an id that is not one", async () => {
    const t = setupTest();
    reply = () => new Response(JSON.stringify({ name: "restricted_api_key" }), { status: 401 });
    expect(await t.action(internal.functions.mailCanary.delivery, { id: "abc" })).toEqual({
      lastEvent: "unreadable:restricted_api_key",
    });
    const before = sent.length;
    expect(await t.action(internal.functions.mailCanary.delivery, { id: "../domains" })).toEqual({ lastEvent: "bad_id" });
    expect(sent.length).toBe(before);
  });
});
