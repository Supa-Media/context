import { afterEach, describe, expect, test, vi } from "vitest";
import { createUser, createWorkspace, setupTest } from "./fixtures.helpers";
import { cleanName, MAX_CODE_TRIES, NAME_FIRST_ENV_VAR, nameFirstSetupOn } from "../functions/lib/textSetup/nameFirst";

/**
 * A NAME, THEN A USERNAME SUGGESTED FROM IT (Sayo, 2026-11-30, decision 1), as Tex's onboarding turn asks for each.
 *
 * What must hold:
 *
 *  - Tex offers a free username made from the name, and a refused pick comes with a fresh one;
 *  - an account that already has a name is never asked it;
 *  - over SMS, whose sender can be faked, no pick makes anything until the
 *    six-digit code texted to the number comes back, bound to that one pick.
 *
 * The word lists that read a yes or a greeting here went on 2026-12-22 (`textSetupModel.test.ts`).
 */

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const PHONE = "+15555550100";

type T = ReturnType<typeof setupTest>;
type Said = { word?: string; name?: string; code?: string };

async function agentPost(t: T, body: unknown) {
  const response = await t.fetch("/agent-texts/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as Record<string, unknown> };
}

/** One thing Tex read, or with nothing said a peek at where setup stands. */
const step = async (t: T, said?: Said, extra: Record<string, unknown> = {}) =>
  (await agentPost(t, { phone: PHONE, flow: "model", ...(said === undefined ? { peek: true } : { said }), ...extra })).body;
const sms = (t: T, said?: Said) => step(t, said, { sms: true });

async function admit(t: T, phone = PHONE) {
  await t.run((ctx) => ctx.db.insert("waitlist", { phone, status: "admitted", joinedAt: 1, source: "login" }));
}

async function counts(t: T) {
  return await t.run(async (ctx) => ({
    users: (await ctx.db.query("users").collect()).length,
    workspaces: (await ctx.db.query("workspaces").collect()).length,
    links: (await ctx.db.query("phoneLinks").collect()).length,
  }));
}

async function made(t: T) {
  return await t.run(async (ctx) => ({
    user: await ctx.db.query("users").withIndex("by_phone", (q) => q.eq("phone", PHONE)).unique(),
    workspace: await ctx.db.query("workspaces").filter((q) => q.eq(q.field("kind"), "personal")).first(),
    rows: await ctx.db.query("textSetups").collect(),
  }));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("where the about-you comes before Gmail", () => {
  test("staging and previews by default, production only when switched on", () => {
    expect(nameFirstSetupOn({ APP_ENV: "staging" })).toBe(true);
    expect(nameFirstSetupOn({ APP_ENV: "production" })).toBe(false);
    expect(nameFirstSetupOn({})).toBe(false);
    expect(nameFirstSetupOn({ APP_ENV: "production", [NAME_FIRST_ENV_VAR]: "on" })).toBe(true);
    expect(nameFirstSetupOn({ APP_ENV: "staging", [NAME_FIRST_ENV_VAR]: "off" })).toBe(false);
  });

  test("setup itself runs the same whatever the switch says", async () => {
    for (const value of ["on", "off"]) {
      vi.stubEnv(NAME_FIRST_ENV_VAR, value);
      const t = setupTest();
      await admit(t);
      expect(await step(t)).toEqual({ status: "ask_name" });
    }
  }, 20_000);
});

describe("over iMessage", () => {
  test("a taken handle offers the next free one, and a taken pick says so beside a fresh one", async () => {
    const t = setupTest();
    await admit(t);
    const other = await createUser(t, "other@example.invalid");
    await createWorkspace(t, other, "ada", { kind: "personal" });
    expect(await step(t, { name: "Ada Lovelace" })).toEqual({ status: "suggest", name: "Ada Lovelace", suggested: "ada-lovelace" });
    expect(await step(t, { word: "ada" })).toEqual({ status: "rejected", reason: "taken", handle: "ada", suggested: "ada-lovelace" });
    expect(await step(t, { word: "admin" })).toMatchObject({ status: "rejected", reason: "reserved" });
    expect((await counts(t)).users).toBe(1);
    expect(await step(t, { word: "countess" })).toMatchObject({ status: "set_up", handle: "countess", name: "Ada Lovelace" });
    expect((await made(t)).rows).toEqual([]);
  });

  test("a name with no Latin letters offers no username, and one with no letters is refused", async () => {
    const t = setupTest();
    await admit(t);
    expect(await step(t, { name: "123" })).toEqual({ status: "rejected", reason: "not_a_name" });
    expect(await step(t, { name: "李" })).toEqual({ status: "suggest", name: "李" });
  });

  test("an account that already has a name is never asked it", async () => {
    const t = setupTest();
    const userId = await createUser(t, "grace@example.invalid");
    await t.run((ctx) => ctx.db.patch(userId, { phone: PHONE, phoneVerificationTime: Date.now(), name: "Grace Hopper" }));
    expect(await step(t)).toEqual({ status: "suggest", name: "Grace Hopper", suggested: "grace" });
    expect(await step(t, { word: "grace" })).toMatchObject({ status: "set_up", handle: "grace" });
    expect((await t.run((ctx) => ctx.db.get(userId)))?.name).toBe("Grace Hopper");
    expect((await counts(t)).users).toBe(1);
  });

  test("filler around the name an account has is dropped, and a name is never emptied", () => {
    expect(cleanName("call me Tess")).toBe("Tess");
    expect(cleanName("Hi! I’m Ada Lovelace")).toBe("Ada Lovelace");
    expect(cleanName("my name is Grace Hopper lol")).toBe("Grace Hopper");
    expect(cleanName("it's Kofi here")).toBe("Kofi");
    expect(cleanName("you can call me Mo")).toBe("Mo");
    expect(cleanName("Ada Lovelace")).toBe("Ada Lovelace");
    expect(cleanName("Callum Reid")).toBe("Callum Reid");
    // A text that is only filler holds no name, so Tex asks again (simulator, 2026-12-01: "hi again" offered @again).
    expect(cleanName("hi again")).toBeUndefined();
    expect(cleanName("hey there")).toBeUndefined();
    expect(cleanName("Tex")).toBe("Tex");
  });
});

describe("over SMS, whose sender can be faked", () => {
  test("a pick waits on the code texted to the number, and only that code makes the account", async () => {
    const t = setupTest();
    await admit(t);
    expect(await sms(t)).toEqual({ status: "ask_name" });
    expect(await sms(t, { name: "Ada" })).toEqual({ status: "suggest", name: "Ada", suggested: "ada" });
    const confirm = await sms(t, { word: "ada" });
    expect(confirm).toMatchObject({ status: "confirm", handle: "ada", code: expect.stringMatching(/^[0-9]{6}$/) });
    expect(await counts(t)).toEqual({ users: 0, workspaces: 0, links: 0 });
    // Nothing kept is the code itself.
    expect(JSON.stringify((await made(t)).rows)).not.toContain(String(confirm.code));

    const wrong = String(confirm.code) === "000000" ? "111111" : "000000";
    expect(await sms(t, { code: wrong })).toEqual({ status: "rejected", reason: "wrong_code", handle: "ada" });
    expect(await counts(t)).toEqual({ users: 0, workspaces: 0, links: 0 });
    // A code sent over iMessage is no SMS pick's proof: the pick still waits.
    expect(await step(t, { code: String(confirm.code) })).toEqual({ status: "confirm", handle: "ada" });
    expect(await counts(t)).toEqual({ users: 0, workspaces: 0, links: 0 });

    expect(await sms(t, { code: String(confirm.code) })).toMatchObject({ status: "set_up", handle: "ada" });
    expect((await made(t)).user?.name).toBe("Ada");
  });

  test("a new pick takes a new code, and the old one no longer works", async () => {
    const t = setupTest();
    await admit(t);
    await sms(t);
    await sms(t, { name: "Ada" });
    const first = await sms(t, { word: "ada" });
    const second = await sms(t, { word: "countess" });
    expect(second).toMatchObject({ status: "confirm", handle: "countess" });
    if (first.code !== second.code) {
      expect(await sms(t, { code: String(first.code) })).toEqual({ status: "rejected", reason: "wrong_code", handle: "countess" });
    }
    expect(await sms(t, { code: String(second.code) })).toMatchObject({ status: "set_up", handle: "countess" });
  });

  test("wrong codes drop the pick", async () => {
    const t = setupTest();
    await admit(t);
    await sms(t);
    await sms(t, { name: "Ada" });
    const confirm = await sms(t, { word: "ada" });
    const wrong = String(confirm.code) === "000000" ? "111111" : "000000";
    for (let i = 0; i < MAX_CODE_TRIES; i++) await sms(t, { code: wrong });
    expect(await sms(t, { code: String(confirm.code) })).toEqual({ status: "suggest", name: "Ada", suggested: "ada" });
    expect(await counts(t)).toEqual({ users: 0, workspaces: 0, links: 0 });
  });

  test("the texted code lasts ten minutes, however many tries were made (Pass 19 F-8)", async () => {
    // Each wrong try moved the row's time, and the code lived as long as the row (a day): it never expired on its own.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const t = setupTest();
      await admit(t);
      await sms(t);
      await sms(t, { name: "Ada" });
      const confirm = await sms(t, { word: "ada" });
      const wrong = String(confirm.code) === "000000" ? "111111" : "000000";
      vi.setSystemTime(Date.now() + 9 * 60 * 1000);
      expect(await sms(t, { code: wrong })).toEqual({ status: "rejected", reason: "wrong_code", handle: "ada" });
      vi.setSystemTime(Date.now() + 2 * 60 * 1000);
      // Expired: the pick is dropped as five wrong tries drop it, and the right code makes nothing.
      expect(await sms(t, { code: String(confirm.code) })).toEqual({ status: "suggest", name: "Ada", suggested: "ada" });
      expect(await counts(t)).toEqual({ users: 0, workspaces: 0, links: 0 });
      // Picking again texts a new code, which works.
      const again = await sms(t, { word: "ada" });
      expect(again).toMatchObject({ status: "confirm", handle: "ada" });
      expect(await sms(t, { code: String(again.code) })).toMatchObject({ status: "set_up", handle: "ada" });
    } finally {
      vi.useRealTimers();
    }
  });
});
