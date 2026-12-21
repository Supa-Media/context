import { describe, expect, test } from "vitest";
import { setupTest } from "./fixtures.helpers";
import { plainName } from "../functions/lib/textSetup/nameFirst";

/**
 * TEX READS THE TEXT (Dev, 2026-12-21, after a new person's "Yes that is good" was asked again three times and "Bye"
 * became her username).
 *
 * What must hold:
 *
 *  - `flow: "model"` takes exactly the name or the username Tex's onboarding turn sends: no word list judges them;
 *  - a peek says where setup stands without taking a step, counting against the hour or minting a code;
 *  - code still decides everything else: format, reserved, taken, and over SMS the code texted to the number.
 *
 * ## Sabotage record (temporary local edits, reverted; failures measured)
 *
 *   `modelStep` judging the word with `setupAvailability` (word lists)    1
 *   peek counting against the hour (peek path removed)                    1
 *   SMS pick in the model flow set up without its code                    1
 */

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const PHONE = "+15555550101";

type T = ReturnType<typeof setupTest>;

async function agentPost(t: T, body: unknown) {
  const response = await t.fetch("/agent-texts/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as Record<string, unknown> };
}

const peek = async (t: T, extra: Record<string, unknown> = {}) => (await agentPost(t, { phone: PHONE, flow: "model", peek: true, ...extra })).body;
const said = async (t: T, s: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  (await agentPost(t, { phone: PHONE, flow: "model", said: s, ...extra })).body;

async function admit(t: T) {
  await t.run((ctx) => ctx.db.insert("waitlist", { phone: PHONE, status: "admitted", joinedAt: 1, source: "login" }));
}

async function made(t: T) {
  return await t.run(async (ctx) => ({
    user: await ctx.db.query("users").withIndex("by_phone", (q) => q.eq("phone", PHONE)).unique(),
    workspace: await ctx.db.query("workspaces").filter((q) => q.eq(q.field("kind"), "personal")).first(),
  }));
}

describe("Tex reads the text", () => {
  test("a name, then the username on offer, makes the account with both", async () => {
    const t = setupTest();
    await admit(t);
    expect(await peek(t)).toEqual({ status: "ask_name" });
    expect(await said(t, { name: "Keianna" })).toEqual({ status: "suggest", name: "Keianna", suggested: "keianna" });
    expect(await peek(t)).toEqual({ status: "suggest", name: "Keianna", suggested: "keianna" });
    const done = await said(t, { word: "keianna" });
    expect(done).toMatchObject({ status: "set_up", handle: "keianna", name: "Keianna" });
    const { user, workspace } = await made(t);
    expect(user?.name).toBe("Keianna");
    expect(workspace?.slug).toBe("keianna");
  });

  test("no word list judges what Tex sends: a name is kept whole and a chosen username is taken as chosen", async () => {
    const t = setupTest();
    await admit(t);
    await peek(t);
    expect(await said(t, { name: "Sup Lee" })).toMatchObject({ status: "suggest", name: "Sup Lee" });
    expect(await said(t, { word: "good" })).toMatchObject({ status: "set_up", handle: "good" });
  });

  test("a name can change while a username is on offer", async () => {
    const t = setupTest();
    await admit(t);
    await peek(t);
    await said(t, { name: "Kei" });
    expect(await said(t, { name: "Keianna Brown" })).toMatchObject({ status: "suggest", name: "Keianna Brown", suggested: "keianna" });
  });

  test("code still refuses a reserved or malformed username, beside a fresh offer", async () => {
    const t = setupTest();
    await admit(t);
    await peek(t);
    await said(t, { name: "Keianna" });
    expect(await said(t, { word: "workspace" })).toMatchObject({ status: "rejected", reason: "reserved", suggested: "keianna" });
    expect((await made(t)).user).toBeNull();
  });

  test("a peek takes no step and never counts against the hour", async () => {
    const t = setupTest();
    await admit(t);
    for (let i = 0; i < 25; i++) expect(await peek(t)).toEqual({ status: "ask_name" });
    expect(await said(t, { name: "Keianna" })).toMatchObject({ status: "suggest" });
    expect((await agentPost(t, { phone: PHONE, flow: "model", peek: true, said: { word: "keianna" } })).status).toBe(400);
    expect((await agentPost(t, { phone: PHONE, peek: true })).status).toBe(400);
    expect((await made(t)).user).toBeNull();
  });

  test("over SMS, a pick waits on the code texted to the number, and a peek says so without a new code", async () => {
    const t = setupTest();
    await admit(t);
    await peek(t, { sms: true });
    await said(t, { name: "Keianna" }, { sms: true });
    const held = await said(t, { word: "keianna" }, { sms: true });
    expect(held).toMatchObject({ status: "confirm", handle: "keianna" });
    expect(typeof held.code).toBe("string");
    expect(await peek(t, { sms: true })).toEqual({ status: "confirm", handle: "keianna" });
    expect((await made(t)).user).toBeNull();
    expect(await said(t, { code: "000000" === held.code ? "111111" : "000000" }, { sms: true })).toMatchObject({ status: "rejected", reason: "wrong_code" });
    expect(await said(t, { code: held.code }, { sms: true })).toMatchObject({ status: "set_up", handle: "keianna" });
  });

  test("a name Tex reads keeps only a name's characters", () => {
    expect(plainName("Keianna!")).toBe("Keianna");
    expect(plainName("Mary-Jane O'Neil")).toBe("Mary-Jane O'Neil");
    expect(plainName("123")).toBeUndefined();
  });
});
