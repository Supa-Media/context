import { afterEach, describe, expect, test, vi } from "vitest";
import { createUser, createWorkspace, setupTest } from "./fixtures.helpers";
import { cleanName, handleSeeds, MAX_CODE_TRIES, NAME_FIRST_ENV_VAR, nameFirstSetupOn } from "../functions/lib/textSetup/nameFirst";

/**
 * NAME FIRST, THEN A HANDLE SUGGESTED FROM IT (Sayo, 2026-11-30, decision 1).
 *
 * What must hold:
 *
 *  - Tex asks for the name, offers a free handle made from it, and a yes or
 *    the person's own word makes the account, with that name on it;
 *  - a name Tex already has, or one the first text introduced, skips the ask;
 *  - over SMS, whose sender can be faked, no pick makes anything until the
 *    six-digit code texted to the number comes back, bound to that one pick;
 *  - it runs only where it is switched on and the Worker asks for it, so the
 *    draft copy never reaches production before Tess signs it off.
 *
 * ## Sabotage record (temporary local edits, reverted; failures measured)
 *
 *   `nameFirstSetupOn` always true                                        1
 *   SMS pick set up without its code                                      2
 *   the code not bound to the pick (any code accepted)                    2
 *   wrong tries never drop the pick                                       1
 *   the texted name not kept on the account                               1
 *   a known name not skipping the ask                                     1
 */

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const PHONE = "+15555550100";

type T = ReturnType<typeof setupTest>;
type Said = { word?: string; name?: string; introduced?: boolean; yes?: boolean; code?: string };

async function agentPost(t: T, body: unknown) {
  const response = await t.fetch("/agent-texts/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as Record<string, unknown> };
}

const step = async (t: T, said: Said = {}, extra: Record<string, unknown> = {}) =>
  (await agentPost(t, { phone: PHONE, flow: "name", said, ...extra })).body;
const sms = (t: T, said: Said = {}) => step(t, said, { sms: true });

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

function nameFirstOn() {
  vi.stubEnv(NAME_FIRST_ENV_VAR, "on");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("where it runs", () => {
  test("staging and previews by default, production only when switched on", () => {
    expect(nameFirstSetupOn({ APP_ENV: "staging" })).toBe(true);
    expect(nameFirstSetupOn({ APP_ENV: "production" })).toBe(false);
    expect(nameFirstSetupOn({})).toBe(false);
    expect(nameFirstSetupOn({ APP_ENV: "production", [NAME_FIRST_ENV_VAR]: "on" })).toBe(true);
    expect(nameFirstSetupOn({ APP_ENV: "staging", [NAME_FIRST_ENV_VAR]: "off" })).toBe(false);
  });

  test("off, a Worker that asks for it still gets the handle-first exchange", async () => {
    vi.stubEnv(NAME_FIRST_ENV_VAR, "off");
    const t = setupTest();
    await admit(t);
    expect(await step(t)).toEqual({ status: "ask" });
  }, 20_000);

  test("on, a Worker that does not ask for it still gets the handle-first exchange", async () => {
    nameFirstOn();
    const t = setupTest();
    await admit(t);
    expect((await agentPost(t, { phone: PHONE })).body).toEqual({ status: "ask" });
  });

  test("refuses a said that is not held to its shape", async () => {
    nameFirstOn();
    const t = setupTest();
    for (const said of [[], "ada", { word: "two words" }, { code: "12345" }, { code: 123456 }, { name: "x".repeat(81) }, { text: "hi" }]) {
      expect((await agentPost(t, { phone: PHONE, flow: "name", said })).status).toBe(400);
    }
    expect((await agentPost(t, { phone: PHONE, flow: "handle" })).status).toBe(400);
    expect((await agentPost(t, { phone: PHONE, sms: "yes" })).status).toBe(400);
  });
});

describe("over iMessage", () => {
  test("asks the name, offers a handle from it, and a yes makes the account with that name", async () => {
    nameFirstOn();
    const t = setupTest();
    await admit(t);
    expect(await step(t, { word: "hi", name: "hi" })).toEqual({ status: "ask_name" });
    expect(await step(t, { name: "Ada Lovelace" })).toEqual({ status: "suggest", name: "Ada Lovelace", suggested: "ada" });
    expect(await counts(t)).toEqual({ users: 0, workspaces: 0, links: 0 });
    expect(await step(t, { word: "yes", yes: true })).toMatchObject({ status: "set_up", handle: "ada", name: "Ada Lovelace" });
    const { user, workspace, rows } = await made(t);
    expect(user?.name).toBe("Ada Lovelace");
    expect(workspace).toMatchObject({ slug: "ada", displayName: "Ada Lovelace" });
    expect(rows).toEqual([]);
  });

  test("the username is made from their name only, never the words around it", async () => {
    // Staging, Sayo, 2026-12-01: "call me Tess" was kept whole and Tex offered @call-tess.
    nameFirstOn();
    const t = setupTest();
    await admit(t);
    await step(t);
    expect(await step(t, { name: "call me Tess" })).toEqual({ status: "suggest", name: "Tess", suggested: "tess" });
    const other = setupTest();
    await admit(other);
    const holder = await createUser(other, "holder@example.invalid");
    await createWorkspace(other, holder, "tess", { kind: "personal" });
    await step(other);
    expect(await step(other, { name: "hey Tex, I'm Tess Olujide" })).toEqual({ status: "suggest", name: "Tess Olujide", suggested: "tess-olujide" });
  });

  test("filler around a name is dropped, and a name is never emptied", () => {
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

  test("a text with no name in it is asked again, never offered as a username", async () => {
    nameFirstOn();
    const t = setupTest();
    await admit(t);
    await step(t);
    expect(await step(t, { name: "hi again" })).toEqual({ status: "rejected", reason: "not_a_name" });
    expect(await step(t, { name: "Ada" })).toMatchObject({ status: "suggest", name: "Ada", suggested: "ada" });
  });

  test("their own word instead of the suggestion", async () => {
    nameFirstOn();
    const t = setupTest();
    await admit(t);
    await step(t);
    await step(t, { name: "Ada Lovelace" });
    expect(await step(t, { word: "countess" })).toMatchObject({ status: "set_up", handle: "countess" });
  });

  test("one word that accepts the suggestion takes it, never becomes the username", async () => {
    // Staging, Workhorse, 2026-12-02: "good" to the suggested username set it up as @good.
    nameFirstOn();
    for (const word of ["good", "Great!", "cool", "fine."]) {
      const t = setupTest();
      await admit(t);
      await step(t);
      await step(t, { name: "Ada Lovelace" });
      expect(await step(t, { word, name: word })).toMatchObject({ status: "set_up", handle: "ada", name: "Ada Lovelace" });
    }
  });

  test("with no username on offer, a bare \"good\" is asked again, never taken as the pick", async () => {
    nameFirstOn();
    const t = setupTest();
    await admit(t);
    await step(t);
    // No free username can be made from a name with no Latin letters, so nothing is on offer.
    expect(await step(t, { name: "李" })).toEqual({ status: "suggest", name: "李" });
    expect(await step(t, { word: "good", name: "good" })).toMatchObject({ status: "rejected", reason: "reserved" });
    expect((await counts(t)).users).toBe(0);
  });

  test("a taken handle offers the next free one, and a taken pick says so beside a fresh one", async () => {
    nameFirstOn();
    const t = setupTest();
    await admit(t);
    const other = await createUser(t, "other@example.invalid");
    await createWorkspace(t, other, "ada", { kind: "personal" });
    await step(t);
    expect(await step(t, { name: "Ada Lovelace" })).toEqual({ status: "suggest", name: "Ada Lovelace", suggested: "ada-lovelace" });
    expect(await step(t, { word: "ada" })).toEqual({ status: "rejected", reason: "taken", handle: "ada", suggested: "ada-lovelace" });
    expect(await step(t, { word: "admin" })).toMatchObject({ status: "rejected", reason: "reserved" });
    // A greeting mid-setup is never held as the pick (production rerun, 2026-12-01: "hi" became @hi).
    for (const word of ["hi", "Hey", "yo"]) {
      expect(await step(t, { word, name: word })).toMatchObject({ status: "rejected", reason: "reserved", suggested: "ada-lovelace" });
    }
    expect(await step(t, { name: "what is this" })).toEqual({ status: "rejected", reason: "not_a_handle", suggested: "ada-lovelace" });
    expect((await counts(t)).users).toBe(1);
  });

  test("a text that is no name is asked again", async () => {
    nameFirstOn();
    const t = setupTest();
    await admit(t);
    await step(t);
    expect(await step(t, { name: "123" })).toEqual({ status: "rejected", reason: "not_a_name" });
    expect(await step(t)).toEqual({ status: "rejected", reason: "not_a_name" });
  });

  test("a first text that introduces them skips the ask", async () => {
    nameFirstOn();
    const t = setupTest();
    await admit(t);
    expect(await step(t, { name: "Ada", introduced: true })).toEqual({ status: "suggest", name: "Ada", suggested: "ada" });
  });

  test("an account that already has a name is never asked it", async () => {
    nameFirstOn();
    const t = setupTest();
    const userId = await createUser(t, "grace@example.invalid");
    await t.run((ctx) => ctx.db.patch(userId, { phone: PHONE, phoneVerificationTime: Date.now(), name: "Grace Hopper" }));
    expect(await step(t, { word: "hi", name: "hi" })).toEqual({ status: "suggest", name: "Grace Hopper", suggested: "grace" });
    expect(await step(t, { yes: true })).toMatchObject({ status: "set_up", handle: "grace" });
    expect((await t.run((ctx) => ctx.db.get(userId)))?.name).toBe("Grace Hopper");
    expect((await counts(t)).users).toBe(1);
  });
});

describe("over SMS, whose sender can be faked", () => {
  test("a pick waits on the code texted to the number, and only that code makes the account", async () => {
    nameFirstOn();
    const t = setupTest();
    await admit(t);
    expect(await sms(t)).toEqual({ status: "ask_name" });
    expect(await sms(t, { name: "Ada" })).toEqual({ status: "suggest", name: "Ada", suggested: "ada" });
    const confirm = await sms(t, { yes: true });
    expect(confirm).toMatchObject({ status: "confirm", handle: "ada", code: expect.stringMatching(/^[0-9]{6}$/) });
    expect(await counts(t)).toEqual({ users: 0, workspaces: 0, links: 0 });
    // Nothing kept is the code itself.
    expect(JSON.stringify((await made(t)).rows)).not.toContain(String(confirm.code));

    const wrong = String(confirm.code) === "000000" ? "111111" : "000000";
    expect(await sms(t, { code: wrong })).toEqual({ status: "rejected", reason: "wrong_code", handle: "ada" });
    expect(await counts(t)).toEqual({ users: 0, workspaces: 0, links: 0 });
    // A code sent over iMessage is no SMS pick's proof, and is not a handle either.
    expect(await step(t, { code: String(confirm.code) })).toMatchObject({ status: "rejected", reason: "not_a_handle" });

    expect(await sms(t, { code: String(confirm.code) })).toMatchObject({ status: "set_up", handle: "ada" });
    expect((await made(t)).user?.name).toBe("Ada");
  });

  test("a new pick takes a new code, and the old one no longer works", async () => {
    nameFirstOn();
    const t = setupTest();
    await admit(t);
    await sms(t);
    await sms(t, { name: "Ada" });
    const first = await sms(t, { yes: true });
    const second = await sms(t, { word: "countess" });
    expect(second).toMatchObject({ status: "confirm", handle: "countess" });
    if (first.code !== second.code) {
      expect(await sms(t, { code: String(first.code) })).toEqual({ status: "rejected", reason: "wrong_code", handle: "countess" });
    }
    expect(await sms(t, { code: String(second.code) })).toMatchObject({ status: "set_up", handle: "countess" });
  });

  test("wrong codes drop the pick", async () => {
    nameFirstOn();
    const t = setupTest();
    await admit(t);
    await sms(t);
    await sms(t, { name: "Ada" });
    const confirm = await sms(t, { yes: true });
    const wrong = String(confirm.code) === "000000" ? "111111" : "000000";
    for (let i = 0; i < MAX_CODE_TRIES; i++) await sms(t, { code: wrong });
    expect(await sms(t, { code: String(confirm.code) })).toMatchObject({ status: "rejected", reason: "not_a_handle" });
    expect(await counts(t)).toEqual({ users: 0, workspaces: 0, links: 0 });
  });

  test("the texted code lasts ten minutes, however many tries were made (Pass 19 F-8)", async () => {
    // Each wrong try moved the row's time, and the code lived as long as the row (a day): it never expired on its own.
    nameFirstOn();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const t = setupTest();
      await admit(t);
      await sms(t);
      await sms(t, { name: "Ada" });
      const confirm = await sms(t, { yes: true });
      const wrong = String(confirm.code) === "000000" ? "111111" : "000000";
      vi.setSystemTime(Date.now() + 9 * 60 * 1000);
      expect(await sms(t, { code: wrong })).toEqual({ status: "rejected", reason: "wrong_code", handle: "ada" });
      vi.setSystemTime(Date.now() + 2 * 60 * 1000);
      // Expired: the pick is dropped as five wrong tries drop it, and the right code makes nothing.
      expect(await sms(t, { code: String(confirm.code) })).toMatchObject({ status: "rejected", reason: "not_a_handle" });
      expect(await counts(t)).toEqual({ users: 0, workspaces: 0, links: 0 });
      // Picking again texts a new code, which works.
      const again = await sms(t, { yes: true });
      expect(again).toMatchObject({ status: "confirm", handle: "ada" });
      expect(await sms(t, { code: String(again.code) })).toMatchObject({ status: "set_up", handle: "ada" });
    } finally {
      vi.useRealTimers();
    }
  });

  test("handle first, an SMS's word waits on the code texted to the number", async () => {
    vi.stubEnv(NAME_FIRST_ENV_VAR, "off");
    const t = setupTest();
    await admit(t);
    // The Worker sends every text as name first's fields; handle first reads only the word and the code.
    const handleFirst = async (said: Said) => (await agentPost(t, { phone: PHONE, flow: "name", said, sms: true })).body;
    expect(await handleFirst({ word: "hi", name: "hi" })).toEqual({ status: "ask" });
    // A one-word candidate alone, the old way, still makes nothing.
    expect((await agentPost(t, { phone: PHONE, candidate: "ada", sms: true })).body).toEqual({ status: "rejected", reason: "not_a_handle" });
    expect(await handleFirst({ yes: true })).toEqual({ status: "rejected", reason: "not_a_handle" });
    const confirm = await handleFirst({ word: "launchcheck", name: "launchcheck" });
    expect(confirm).toMatchObject({ status: "confirm", handle: "launchcheck", code: expect.stringMatching(/^[0-9]{6}$/) });
    expect(await counts(t)).toEqual({ users: 0, workspaces: 0, links: 0 });
    const wrong = String(confirm.code) === "000000" ? "111111" : "000000";
    expect(await handleFirst({ code: wrong })).toEqual({ status: "rejected", reason: "wrong_code", handle: "launchcheck" });
    expect(await handleFirst({ code: String(confirm.code) })).toMatchObject({ status: "set_up", handle: "launchcheck" });
    expect(await counts(t)).toEqual({ users: 1, workspaces: 1, links: 1 });
  });

  test("handle first over SMS, a row asked before this shipped takes the handle", async () => {
    vi.stubEnv(NAME_FIRST_ENV_VAR, "off");
    const t = setupTest();
    await admit(t);
    await agentPost(t, { phone: PHONE });
    const confirm = (await agentPost(t, { phone: PHONE, flow: "name", said: { word: "ada" }, sms: true })).body;
    expect(confirm).toMatchObject({ status: "confirm", handle: "ada" });
  });
});
