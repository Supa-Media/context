import { describe, expect, test } from "vitest";
import { TEXTED_SOURCES } from "@context/shared";
import { drainScheduled, setupTest } from "./fixtures.helpers";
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
 *   `modelStep` refusing a greeting or a bare "good" (word lists)          1
 *   peek counting against the hour (peek path removed)                    1
 *   SMS pick in the model flow set up without its code                    1
 *   an unknown `source` refused instead of dropped                        1
 *   a later `source` replacing the first                                  1
 *   the source passed as a first touch (channel `other`)                  5 or more
 *   the phrase beating the waitlist row's `ref`                           1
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
    expect(await said(t, { name: "Ada" })).toEqual({ status: "suggest", name: "Ada", suggested: "ada" });
    expect(await peek(t)).toEqual({ status: "suggest", name: "Ada", suggested: "ada" });
    const done = await said(t, { word: "ada" });
    expect(done).toMatchObject({ status: "set_up", handle: "ada", name: "Ada" });
    const { user, workspace } = await made(t);
    expect(user?.name).toBe("Ada");
    expect(workspace?.slug).toBe("ada");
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
    expect(await said(t, { name: "Ada Brown" })).toMatchObject({ status: "suggest", name: "Ada Brown", suggested: "ada" });
  });

  test("code still refuses a reserved or malformed username, beside a fresh offer", async () => {
    const t = setupTest();
    await admit(t);
    await peek(t);
    await said(t, { name: "Ada" });
    expect(await said(t, { word: "workspace" })).toMatchObject({ status: "rejected", reason: "reserved", suggested: "ada" });
    expect((await made(t)).user).toBeNull();
  });

  test("a peek takes no step and never counts against the hour", async () => {
    const t = setupTest();
    await admit(t);
    for (let i = 0; i < 25; i++) expect(await peek(t)).toEqual({ status: "ask_name" });
    expect(await said(t, { name: "Ada" })).toMatchObject({ status: "suggest" });
    expect((await agentPost(t, { phone: PHONE, flow: "model", peek: true, said: { word: "ada" } })).status).toBe(400);
    expect((await agentPost(t, { phone: PHONE, peek: true })).status).toBe(400);
    expect((await made(t)).user).toBeNull();
  });

  test("over SMS, a pick waits on the code texted to the number, and a peek says so without a new code", async () => {
    const t = setupTest();
    await admit(t);
    await peek(t, { sms: true });
    await said(t, { name: "Ada" }, { sms: true });
    const held = await said(t, { word: "ada" }, { sms: true });
    expect(held).toMatchObject({ status: "confirm", handle: "ada" });
    expect(typeof held.code).toBe("string");
    expect(await peek(t, { sms: true })).toEqual({ status: "confirm", handle: "ada" });
    expect((await made(t)).user).toBeNull();
    expect(await said(t, { code: "000000" === held.code ? "111111" : "000000" }, { sms: true })).toMatchObject({ status: "rejected", reason: "wrong_code" });
    expect(await said(t, { code: held.code }, { sms: true })).toMatchObject({ status: "set_up", handle: "ada" });
  });

  test("a name Tex reads keeps only a name's characters", () => {
    expect(plainName("Ada!")).toBe("Ada");
    expect(plainName("Mary-Jane O'Neil")).toBe("Mary-Jane O'Neil");
    expect(plainName("123")).toBeUndefined();
  });
});

/** SUPA-326: where a first text said the person found Tex is the new account's `ref`, and decides nothing else. */
describe("where they found Tex", () => {
  /** The account's channel and ref, written by what `newPhoneAccount` scheduled. */
  const scheduled = async (t: T) => {
    await drainScheduled(t);
    return await t.run(async (ctx) => (await ctx.db.query("signupChannels").collect()).map(({ channel, ref }) => ({ channel, ref })));
  };

  test.each(TEXTED_SOURCES)("a first text from %s is the account's ref, and the channel is still tex", async (source) => {
    const t = setupTest();
    await admit(t);
    expect(await peek(t, { source })).toEqual({ status: "ask_name" });
    expect(await said(t, { name: "Sam" }, { source })).toEqual({ status: "suggest", name: "Sam", suggested: "sam" });
    // The username comes in a later text, which names no source.
    expect(await said(t, { word: "sam" })).toMatchObject({ status: "set_up", handle: "sam", name: "Sam" });
    expect(await scheduled(t)).toEqual([{ channel: "tex", ref: source }]);
  });

  test("a missing, unknown or malformed source sets up the same, with no ref", async () => {
    for (const source of [undefined, "myspace", "X", "", 7, null, { x: 1 }]) {
      const t = setupTest();
      await admit(t);
      const extra = source === undefined ? {} : { source };
      expect(await peek(t, extra)).toEqual({ status: "ask_name" });
      expect(await said(t, { name: "Sam" }, extra)).toMatchObject({ status: "suggest", suggested: "sam" });
      expect(await said(t, { word: "sam" }, extra)).toMatchObject({ status: "set_up", handle: "sam" });
      expect(await scheduled(t)).toEqual([{ channel: "tex", ref: undefined }]);
    }
  });

  test("the first source named stands", async () => {
    const t = setupTest();
    await admit(t);
    await peek(t, { source: "x" });
    await said(t, { name: "Sam" }, { source: "google" });
    await said(t, { word: "sam" });
    expect(await scheduled(t)).toEqual([{ channel: "tex", ref: "x" }]);
  });

  test("a source lets nobody in", async () => {
    const t = setupTest();
    expect(await peek(t, { source: "x" })).toEqual({ status: "not_eligible" });
    expect((await made(t)).user).toBeNull();
  });

  test("a tagged link the waitlist kept wins over the phrase", async () => {
    const t = setupTest();
    await t.run((ctx) => ctx.db.insert("waitlist", { phone: PHONE, status: "admitted", joinedAt: 1, source: "login", touch: { ref: "x-contextdotlc" } }));
    await peek(t, { source: "google" });
    await said(t, { name: "Sam" });
    await said(t, { word: "sam" });
    expect((await scheduled(t)).map((row) => row.ref)).toEqual(["x-contextdotlc"]);
  });
});
