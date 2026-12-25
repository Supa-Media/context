/**
 * A bot's run on Cloudflare (`functions/botRunGrants.ts`, SUPA-208): the gateway asks, behind its own secret, for a
 * short-lived grant bound to one bot of one person in one workspace, and ends it when the run reports. Every value
 * here is fake.
 *
 * ## Sabotage record
 *
 * Sharing one client id across a person's bots (dropping the bot from `botRunnerClientId`) failed "two bots of one
 * person". Letting a plain member through `runSeat` failed "a plain member ... is refused". Dropping `requireSwitched`
 * from the `behind` handlers failed "the write-behind twins refuse"; minting through the plain mutation for a switched
 * owner failed "a switched owner's run grant is written behind".
 *
 * With a grant for each run on: reusing any active row failed "two runs of one bot at once"; ending every live row
 * failed it and "a late end". With it off, ending only the named tokens failed "off: one row".
 *
 * For Tex's system: minting before reading the two flags failed "with either flag off nothing is minted".
 */

import { describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { hashToken } from "../functions/lib/crypto";
import { addMember, captureError, createUser, createWorkspace, errorCode, gatewayPost, setupTest, type TestConvex } from "./fixtures.helpers";

const HOUR = 60 * 60 * 1000;

async function json(response: Response): Promise<Record<string, any>> {
  return JSON.parse(await response.text()) as Record<string, any>;
}

/** Nora owns `@nora` and the shared `supa`; Ana edits there, Kim is a plain member, Out is in neither. */
async function world() {
  const t = setupTest();
  const nora = await createUser(t, "nora@example.invalid");
  const ana = await createUser(t, "ana@example.invalid");
  const kim = await createUser(t, "kim@example.invalid");
  const out = await createUser(t, "out@example.invalid");
  const noraHome = await createWorkspace(t, nora, "nora", { kind: "personal" });
  await createWorkspace(t, ana, "ana", { kind: "personal" });
  await createWorkspace(t, kim, "kim", { kind: "personal" });
  await createWorkspace(t, out, "out", { kind: "personal" });
  const supa = await createWorkspace(t, nora, "supa", { kind: "shared" });
  await addMember(t, supa, ana, "editor");
  await addMember(t, supa, kim, "member");
  return { t, nora, noraHome, ana, kim, out, supa };
}

async function mint(t: TestConvex, body: Record<string, unknown>, secret?: string) {
  return await gatewayPost(t, "/gateway/bots/run-grant", body, secret === undefined ? {} : { secret });
}

async function sessionFor(t: TestConvex, accessToken: string) {
  return await t.query(internal.functions.controlPlane.resolveGrantByAccessToken, { hashedAccessToken: await hashToken(accessToken) });
}

describe("a bot's run grant", () => {
  test("an owner's bot gets a grant that resolves to a live session for that workspace and person", async () => {
    const { t, nora, supa } = await world();
    const before = Date.now();
    const body = await json(await mint(t, { workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance Bot" }));
    expect(body.grant.accessToken).toMatch(/^cat_[0-9a-f]{64}$/);
    expect(body.grant.expiresAt).toBeGreaterThanOrEqual(before + HOUR);
    expect(body.grant.expiresAt).toBeLessThanOrEqual(Date.now() + HOUR);
    const session = await sessionFor(t, body.grant.accessToken);
    expect(session).toMatchObject({
      grantId: body.grant.grantId,
      clientId: "context_bot_runner_finance",
      clientName: "Finance Bot on Cloudflare",
      actorUserId: nora,
      workspaceId: supa,
      role: "owner",
      scopes: ["context:read", "context:write"],
    });
    // Only the hash is stored.
    const rows = await t.run((ctx) => ctx.db.query("oauthGrants").collect());
    expect(JSON.stringify(rows)).not.toContain(body.grant.accessToken);
  });

  test("the workspace may be named by its slug: the grant is for that workspace, and ending works the same way", async () => {
    const { t, nora, supa } = await world();
    const body = await json(await mint(t, { workspaceId: "supa", owner: "@nora", bot: "sweep", botName: "Sweep" }));
    expect(body.grant.workspaceId).toBe(supa);
    expect(await sessionFor(t, body.grant.accessToken)).toMatchObject({ actorUserId: nora, workspaceId: supa, role: "owner" });
    expect((await json(await mint(t, { workspaceId: "@Supa", owner: "@nora", bot: "sweep", botName: "Sweep" }))).grant.grantId).toBe(body.grant.grantId);
    expect((await json(await mint(t, { workspaceId: "nosuch", owner: "@nora", bot: "sweep", botName: "Sweep" }))).grant).toBeNull();
    expect((await json(await gatewayPost(t, "/gateway/bots/run-end", { workspaceId: "supa", owner: "@nora", bot: "sweep" }))).status).toBe("ended");
  });

  test("an editor's bot gets one too, named without the @", async () => {
    const { t, ana, supa } = await world();
    const body = await json(await mint(t, { workspaceId: supa, owner: "ana", bot: "ops-2", botName: "Ops" }));
    expect(await sessionFor(t, body.grant.accessToken)).toMatchObject({ actorUserId: ana, workspaceId: supa, role: "editor" });
  });

  test("a plain member, a non-member and an unknown handle are refused with the same null", async () => {
    const { t, supa } = await world();
    for (const owner of ["@kim", "@out", "@nobody-here", "out@example.invalid"]) {
      const response = await mint(t, { workspaceId: supa, owner, bot: "finance", botName: "Finance" });
      // An address is not a handle: malformed, not a null.
      if (owner.includes("@example")) {
        expect(response.status).toBe(400);
        continue;
      }
      expect(response.status).toBe(200);
      expect(await json(response)).toEqual({ grant: null });
    }
    // An unknown or malformed workspace id.
    expect(await json(await mint(t, { workspaceId: "not-a-workspace", owner: "@nora", bot: "finance", botName: "Finance" }))).toEqual({ grant: null });
    expect(await t.run((ctx) => ctx.db.query("oauthGrants").collect())).toEqual([]);
  });

  test("a bad bot name or display name is a 400 and mints nothing", async () => {
    const { t, supa } = await world();
    const ok = { workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance" };
    for (const change of [
      { bot: "Finance" },
      { bot: "-finance" },
      { bot: "a".repeat(41) },
      { bot: "fin/ance" },
      { bot: 7 },
      { botName: "x".repeat(65) },
      { botName: "   " },
      { botName: "Fin\nance" },
      { owner: "" },
    ]) {
      expect((await mint(t, { ...ok, ...change })).status).toBe(400);
    }
    expect(await t.run((ctx) => ctx.db.query("oauthGrants").collect())).toEqual([]);
  });

  test("a wrong or missing gateway secret is a 401 and mints nothing", async () => {
    const { t, supa } = await world();
    const body = { workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance" };
    expect((await mint(t, body, "wrong-secret-0000000000")).status).toBe(401);
    expect((await gatewayPost(t, "/gateway/bots/run-grant", body, { secret: null })).status).toBe(401);
    expect((await gatewayPost(t, "/gateway/bots/run-end", { workspaceId: supa, owner: "@nora", bot: "finance" }, { secret: "wrong-secret-0000000000" })).status).toBe(401);
    expect(await t.run((ctx) => ctx.db.query("oauthGrants").collect())).toEqual([]);
  });

  test("two bots of one person hold two grants, and minting the second leaves the first live", async () => {
    const { t, supa } = await world();
    const first = await json(await mint(t, { workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance" }));
    const second = await json(await mint(t, { workspaceId: supa, owner: "@nora", bot: "ops", botName: "Ops" }));
    expect(second.grant.grantId).not.toBe(first.grant.grantId);
    expect(await sessionFor(t, first.grant.accessToken)).toMatchObject({ grantId: first.grant.grantId, clientId: "context_bot_runner_finance" });
    expect(await sessionFor(t, second.grant.accessToken)).toMatchObject({ grantId: second.grant.grantId, clientId: "context_bot_runner_ops" });
    // The same bot's next run replaces its own token on the same row.
    const again = await json(await mint(t, { workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance" }));
    expect(again.grant.grantId).toBe(first.grant.grantId);
    expect(await sessionFor(t, first.grant.accessToken)).toBeNull();
    expect(await sessionFor(t, again.grant.accessToken)).toMatchObject({ grantId: first.grant.grantId });
    expect(await sessionFor(t, second.grant.accessToken)).not.toBeNull();
  });

  test("run-end expires that bot's grant now and no other", async () => {
    const { t, supa } = await world();
    const finance = await json(await mint(t, { workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance" }));
    const ops = await json(await mint(t, { workspaceId: supa, owner: "@nora", bot: "ops", botName: "Ops" }));
    const end = (bot: string, owner = "@nora", workspaceId: string = supa) => gatewayPost(t, "/gateway/bots/run-end", { workspaceId, owner, bot });
    expect(await json(await end("finance"))).toEqual({ status: "ended" });
    expect(await sessionFor(t, finance.grant.accessToken)).toBeNull();
    expect(await sessionFor(t, ops.grant.accessToken)).not.toBeNull();
    expect(await json(await end("finance"))).toEqual({ status: "none" });
    expect(await json(await end("finance", "@nobody-here"))).toEqual({ status: "unknown" });
    expect(await json(await end("finance", "@nora", "not-a-workspace"))).toEqual({ status: "unknown" });
    expect((await end("Bad Bot")).status).toBe(400);
  });

  test("a person removed from the workspace loses the run's grant at once", async () => {
    const { t, ana, supa } = await world();
    const body = await json(await mint(t, { workspaceId: supa, owner: "@ana", bot: "ops", botName: "Ops" }));
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace_user", (q) => q.eq("workspaceId", supa).eq("userId", ana))
        .unique();
      await ctx.db.delete(row!._id);
    });
    expect(await sessionFor(t, body.grant.accessToken)).toBeNull();
  });
});

/** `bots.grant-per-run` for everyone, or off for everyone, by its console row. */
async function grantPerRun(t: TestConvex, by: Id<"users">, mode: "everyone" | "off", flagId = "bots.grant-per-run") {
  await t.run((ctx) => ctx.db.insert("featureFlags", { flagId, mode, updatedAt: 0, updatedBy: by }));
}

describe("a grant for each run of a bot (bots.grant-per-run)", () => {
  const run = (supa: Id<"workspaces">) => ({ workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance" });
  const endOf = async (t: TestConvex, supa: Id<"workspaces">, tokens?: string[], bot = "finance", owner = "@nora") =>
    await gatewayPost(t, "/gateway/bots/run-end", {
      workspaceId: supa,
      owner,
      bot,
      ...(tokens === undefined ? {} : { hashedAccessTokens: await Promise.all(tokens.map((token) => hashToken(token))) }),
    });

  test("two runs of one bot at once: neither loses access, and ending one leaves the other", async () => {
    const { t, nora, supa } = await world();
    await grantPerRun(t, nora, "everyone");
    const first = (await json(await mint(t, run(supa)))).grant;
    const second = (await json(await mint(t, run(supa)))).grant;
    expect(second.grantId).not.toBe(first.grantId);
    expect(await sessionFor(t, first.accessToken)).toMatchObject({ grantId: first.grantId, clientId: "context_bot_runner_finance" });
    expect(await sessionFor(t, second.accessToken)).toMatchObject({ grantId: second.grantId, clientId: "context_bot_runner_finance" });

    expect(await json(await endOf(t, supa, [first.accessToken]))).toEqual({ status: "ended" });
    expect(await sessionFor(t, first.accessToken)).toBeNull();
    expect(await sessionFor(t, second.accessToken)).toMatchObject({ grantId: second.grantId });
    expect(await json(await endOf(t, supa, [first.accessToken]))).toEqual({ status: "none" });
  });

  test("a late end of a finished run does not end the run now on its row", async () => {
    const { t, nora, supa } = await world();
    await grantPerRun(t, nora, "everyone");
    const old = (await json(await mint(t, run(supa)))).grant;
    await endOf(t, supa, [old.accessToken]);
    const next = (await json(await mint(t, run(supa)))).grant;
    // An expired row is used again, so rows never pile up past the runs live at once.
    expect(next.grantId).toBe(old.grantId);
    expect(await json(await endOf(t, supa, [old.accessToken]))).toEqual({ status: "none" });
    expect(await sessionFor(t, next.accessToken)).toMatchObject({ grantId: next.grantId });
  });

  test("a run's end names every token its refreshes brought; naming none ends them all, as an older gateway asks", async () => {
    const { t, nora, supa } = await world();
    await grantPerRun(t, nora, "everyone");
    const tokens: string[] = [];
    for (let i = 0; i < 4; i += 1) tokens.push((await json(await mint(t, run(supa)))).grant.accessToken);
    expect(await json(await endOf(t, supa, tokens.slice(0, 2)))).toEqual({ status: "ended" });
    const live = async () => (await Promise.all(tokens.map((token) => sessionFor(t, token)))).map((session) => session !== null);
    expect(await live()).toEqual([false, false, true, true]);
    expect(await json(await endOf(t, supa))).toEqual({ status: "ended" });
    expect(await live()).toEqual([false, false, false, false]);
  });

  test("a token named under another bot or another person ends nothing, and a malformed list is a 400 that ends nothing", async () => {
    const { t, nora, supa } = await world();
    await grantPerRun(t, nora, "everyone");
    const { accessToken } = (await json(await mint(t, run(supa)))).grant;
    expect(await json(await endOf(t, supa, [accessToken], "ops"))).toEqual({ status: "none" });
    expect(await json(await endOf(t, supa, [accessToken], "finance", "@ana"))).toEqual({ status: "none" });
    for (const hashedAccessTokens of [[], "x", null, [accessToken], [7], Array.from({ length: 9 }, () => "a".repeat(64))]) {
      expect((await gatewayPost(t, "/gateway/bots/run-end", { workspaceId: supa, owner: "@nora", bot: "finance", hashedAccessTokens })).status).toBe(400);
    }
    expect(await sessionFor(t, accessToken)).not.toBeNull();
  });

  test("off: one row for the bot, its next grant replaces the last, and any end ends it, whatever it names", async () => {
    const { t, nora, supa } = await world();
    await grantPerRun(t, nora, "off");
    const first = (await json(await mint(t, run(supa)))).grant;
    const second = (await json(await mint(t, run(supa)))).grant;
    expect(second.grantId).toBe(first.grantId);
    expect(await sessionFor(t, first.accessToken)).toBeNull();
    expect(await sessionFor(t, second.accessToken)).not.toBeNull();
    expect(await json(await endOf(t, supa, [first.accessToken]))).toEqual({ status: "ended" });
    expect(await sessionFor(t, second.accessToken)).toBeNull();
  });

  test("with no console row it is on for staff's bots alone", async () => {
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, "nora@example.invalid");
    try {
      const { t, nora, supa } = await world();
      await t.run((ctx) => ctx.db.patch(nora, { emailVerificationTime: 1 }));
      const minted = async (owner: string) => (await json(await mint(t, { ...run(supa), owner }))).grant.grantId;
      expect(await minted("@nora")).not.toBe(await minted("@nora"));
      expect(await minted("@ana")).toBe(await minted("@ana"));
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("a grant asked for a run on Tex's system (bots.on-tex)", () => {
  const run = (supa: Id<"workspaces">, owner = "@nora") => ({ workspaceId: supa, owner, bot: "finance", botName: "Finance" });

  test("with either flag off nothing is minted, and the run the box has going keeps its token", async () => {
    for (const [onTex, perRun] of [["off", "everyone"], ["everyone", "off"], ["off", "off"]] as const) {
      const { t, nora, supa } = await world();
      await grantPerRun(t, nora, onTex, "bots.on-tex");
      await grantPerRun(t, nora, perRun);
      const going = (await json(await mint(t, run(supa)))).grant;
      const before = await runnerGrants(t);
      expect(await json(await mint(t, { ...run(supa), onTex: true }))).toEqual({ grant: null, off: true });
      expect(await runnerGrants(t)).toEqual(before);
      expect(await sessionFor(t, going.accessToken)).toMatchObject({ grantId: going.grantId });
    }
  });

  test("with both on it is a grant of that run's own, and only the word true asks for it", async () => {
    const { t, nora, supa } = await world();
    await grantPerRun(t, nora, "everyone", "bots.on-tex");
    await grantPerRun(t, nora, "everyone");
    const going = (await json(await mint(t, run(supa)))).grant;
    const tex = (await json(await mint(t, { ...run(supa), onTex: true }))).grant;
    expect(tex.grantId).not.toBe(going.grantId);
    expect(await sessionFor(t, going.accessToken)).not.toBeNull();
    expect(await sessionFor(t, tex.accessToken)).toMatchObject({ actorUserId: nora, clientId: "context_bot_runner_finance" });
  });

  test("a person who may not be acted for there reads the same null as ever, never whether a flag is off", async () => {
    const { t, supa } = await world();
    for (const owner of ["@kim", "@out", "@nobody-here"]) expect(await json(await mint(t, { ...run(supa, owner), onTex: true }))).toEqual({ grant: null });
  });
});

describe("a longer grant, for a computer kept for the person's bots", () => {
  const NEEDED = ["bots.grant-per-run", "bots.own-computers", "bots.dedicated-computers"];
  const run = (supa: Id<"workspaces">, extra: Record<string, unknown> = {}) => ({ workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance", long: true, ...extra });
  const hours = async (t: TestConvex, body: Record<string, unknown>) => {
    const before = Date.now();
    return Math.round(((await json(await mint(t, body))).grant.expiresAt - before) / HOUR);
  };

  test("lasts two hours with every switch on, ends by its own token, and only the word true asks for one", async () => {
    const { t, nora, supa } = await world();
    for (const flag of NEEDED) await grantPerRun(t, nora, "everyone", flag);
    expect(await hours(t, run(supa))).toBe(2);
    for (const long of ["true", 1, false]) expect(await hours(t, run(supa, { long }))).toBe(1);
    const { accessToken } = (await json(await mint(t, run(supa)))).grant;
    await gatewayPost(t, "/gateway/bots/run-end", { workspaceId: supa, owner: "@nora", bot: "finance", hashedAccessTokens: [await hashToken(accessToken)] });
    expect(await sessionFor(t, accessToken)).toBeNull();
  });

  test("is an hour with any switch off, and for a helper", async () => {
    for (const off of NEEDED) {
      const { t, nora, supa } = await world();
      for (const flag of NEEDED) await grantPerRun(t, nora, flag === off ? "off" : "everyone", flag);
      expect(await hours(t, run(supa)), off).toBe(1);
    }
    const { t, nora, supa } = await world();
    for (const flag of NEEDED) await grantPerRun(t, nora, "everyone", flag);
    expect(await hours(t, run(supa, { helper: true }))).toBe(1);
  });
});

describe("a grant for a bot's helper", () => {
  const run = (supa: Id<"workspaces">, extra: Record<string, unknown> = {}) => ({ workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance", ...extra });

  test("is marked by its client, with the bot's own reach, and never takes or gives a row to the bot's own run", async () => {
    for (const mode of ["everyone", "off"] as const) {
      const { t, nora, supa } = await world();
      await grantPerRun(t, nora, mode);
      const own = (await json(await mint(t, run(supa)))).grant;
      const helper = (await json(await mint(t, run(supa, { helper: true })))).grant;
      expect(await sessionFor(t, own.accessToken)).toMatchObject({ clientId: "context_bot_runner_finance" });
      expect(await sessionFor(t, helper.accessToken)).toMatchObject({ clientId: "context_bot_runner_finance.helper", clientName: "Finance's helper", actorUserId: nora, workspaceId: supa, scopes: ["context:read", "context:write"] });
      await t.run((ctx) => ctx.db.patch(helper.grantId, { accessTokenExpiresAt: 1 }));
      expect((await json(await mint(t, run(supa)))).grant.grantId, "an ended helper's row is not the bot's to use again").not.toBe(helper.grantId);
    }
  });

  test("only the word true asks for one, and no bot can be named as one", async () => {
    const { t, supa } = await world();
    for (const helper of ["true", 1, false]) {
      expect(await sessionFor(t, (await json(await mint(t, run(supa, { helper })))).grant.accessToken)).toMatchObject({ clientId: "context_bot_runner_finance" });
    }
    expect((await mint(t, run(supa, { bot: "finance.helper" }))).status).toBe(400);
  });

  test("is ended by its own token, and by an end that names none", async () => {
    const { t, nora, supa } = await world();
    await grantPerRun(t, nora, "everyone");
    const own = (await json(await mint(t, run(supa)))).grant;
    const helpers = [(await json(await mint(t, run(supa, { helper: true })))).grant, (await json(await mint(t, run(supa, { helper: true })))).grant];
    const live = async () => (await Promise.all([own, ...helpers].map((grant) => sessionFor(t, grant.accessToken)))).map((session) => session !== null);
    const end = async (grants?: string[]) => json(await gatewayPost(t, "/gateway/bots/run-end", { ...run(supa), ...(grants ? { hashedAccessTokens: await Promise.all(grants.map(hashToken)) } : {}) }));
    expect(await end([helpers[0].accessToken])).toEqual({ status: "ended" });
    expect(await live()).toEqual([true, false, true]);
    expect(await end()).toEqual({ status: "ended" });
    expect(await live()).toEqual([false, false, false]);
  });
});

/** Switch a person: their personal workspace's connections are decided in its object. */
async function switchPerson(t: TestConvex, workspaceId: Id<"workspaces">): Promise<void> {
  await t.run((ctx) => ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "bucket", since: 0, personAccess: "object", personAccessSince: 0 }));
}

const runnerGrants = (t: TestConvex) =>
  t.run(async (ctx) => (await ctx.db.query("oauthGrants").collect()).filter((grant) => grant.clientId.startsWith("context_bot_runner_")));

async function mintArgs(workspaceId: string, owner: string, bot: string) {
  return {
    workspaceId,
    owner,
    bot,
    botName: "Finance",
    token: { hashedAccessToken: await hashToken(`cat_fake-${bot}-0001`), hashedRefreshToken: await hashToken(`unissued_fake-${bot}-0001`) },
  };
}

describe("a bot's run grant for a person whose connections live in their object", () => {
  test("the plain mint is refused by the switch, and the write-behind twin writes the active row", async () => {
    const { t, noraHome, supa } = await world();
    await switchPerson(t, noraHome);
    const refused = await captureError(async () => t.mutation(internal.functions.botRunGrants.mintBotRunGrant, await mintArgs(supa, "nora", "finance")));
    expect(errorCode(refused)).toBe("workspace_switched");
    expect(await runnerGrants(t)).toEqual([]);

    const granted = await t.mutation(internal.functions.botRunGrants.mintBotRunGrantBehind, await mintArgs(supa, "nora", "finance"));
    if (granted === null || "off" in granted) throw new Error("nothing was minted");
    expect(await runnerGrants(t)).toMatchObject([{ _id: granted.grantId, status: "active", clientId: "context_bot_runner_finance" }]);

    const end = await t.mutation(internal.functions.botRunGrants.endBotRunGrantBehind, { workspaceId: supa, owner: "nora", bot: "finance" });
    expect(end).toEqual({ status: "ended", grantIds: [granted.grantId] });
    const [row] = await runnerGrants(t);
    expect(row!.accessTokenExpiresAt).toBeLessThanOrEqual(Date.now());
  });

  test("the write-behind twins refuse a person who is not switched", async () => {
    const { t, supa } = await world();
    const mint_ = await captureError(async () => t.mutation(internal.functions.botRunGrants.mintBotRunGrantBehind, await mintArgs(supa, "nora", "finance")));
    expect(errorCode(mint_)).toBe("NOT_SWITCHED");
    const end = await captureError(() => t.mutation(internal.functions.botRunGrants.endBotRunGrantBehind, { workspaceId: supa, owner: "nora", bot: "finance" }));
    expect(errorCode(end)).toBe("NOT_SWITCHED");
    expect(await runnerGrants(t)).toEqual([]);
  });

  test("a switched owner's run grant is written behind and handed to the object; one the object does not keep is revoked", async () => {
    const { t, noraHome, supa } = await world();
    await switchPerson(t, noraHome);
    // The test env has no gateway, so the object never takes the row: no token is handed out, and the row is revoked.
    const response = await mint(t, { workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance" });
    expect(response.status).toBe(503);
    expect(await json(response)).toEqual({ error: "connection_not_kept" });
    const rows = await runnerGrants(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "revoked", clientId: "context_bot_runner_finance" });
  });

  test("an unswitched owner of the same workspace still gets a plain grant", async () => {
    const { t, noraHome, supa } = await world();
    await switchPerson(t, noraHome);
    const body = await json(await mint(t, { workspaceId: supa, owner: "@ana", bot: "ops", botName: "Ops" }));
    expect(body.grant.accessToken).toMatch(/^cat_[0-9a-f]{64}$/);
  });
});
