/**
 * Staff flag modes through the real gateway route. A direct write connection follows its staff account unless stopped.
 * Covers scope and membership loss, legacy Stops, internal and helper passes, audit attribution and undo.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@context/shared/src/flags.cjs", async (importOriginal) => {
  const real = await importOriginal<typeof import("@context/shared/src/flags.cjs")>();
  const day = { added: "2026-11-01", expires: "2099-01-01", description: "For this test." };
  const FLAGS = {
    "tex.sample": { label: "Sample", ...day },
    "app.staff-first": { label: "Staff first", ...day, staff: true },
    "app.default-on": { label: "Default on", ...day, defaultOn: true },
    "app.guarded": { label: "Guarded", ...day, guarded: true },
  };
  return { ...real, FLAGS, isFlagId: (value: unknown) => typeof value === "string" && Object.hasOwn(FLAGS, value) };
});

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { BOT_RUNNER_CLIENT_PREFIX } from "../functions/lib/botRunGrants";
import { hashToken } from "../functions/lib/crypto";
import { PUSH_MAX } from "../functions/lib/featureFlagModes";
import { flagsFor } from "../functions/lib/featureFlags";
import { asUser, createUser, createWorkspace, gatewayPost, setupTest, type TestConvex } from "./fixtures.helpers";

vi.setConfig({ testTimeout: 30_000 });

const STAFF = "staff@example.invalid";
const OTHER_STAFF = "second@example.invalid";
const READ = "https://context.lc/note/@supa/projects/sample/read.md";
const HOUR = 60 * 60 * 1000;

let before: string | undefined;
beforeEach(() => {
  before = process.env[ADMIN_EMAILS_ENV_VAR];
  process.env[ADMIN_EMAILS_ENV_VAR] = `${STAFF},${OTHER_STAFF}`;
});
afterEach(() => {
  vi.useRealTimers();
  if (before === undefined) delete process.env[ADMIN_EMAILS_ENV_VAR];
  else process.env[ADMIN_EMAILS_ENV_VAR] = before;
});

let n = 0;
async function connect(t: TestConvex, workspaceId: Id<"workspaces">, userId: Id<"users">, { clientId = `mcp_ai_${(n += 1)}`, clientName = "Claude", mark = false } = {}) {
  const token = `cat_flags_${(n += 1)}_${"0".repeat(24)}`;
  const hashedAccessToken = await hashToken(token);
  const grantId = await t.run(async (ctx) => {
    await ctx.db.insert("oauthClients", { clientId, clientName, redirectUris: [], hashedClientSecret: null, tokenEndpointAuthMethod: "none", grantTypes: [], responseTypes: [], createdAt: Date.now() });
    return await ctx.db.insert("oauthGrants", {
      workspaceId, userId, clientId, scopes: ["context:read", "context:write", "context:private"], hashedAccessToken, hashedRefreshToken: `r_${hashedAccessToken}`,
      accessTokenExpiresAt: Date.now() + 24 * HOUR, status: "active", createdAt: Date.now(), ...(mark ? { maySetFlags: { at: Date.now() } } : {}),
    });
  });
  return { token, grantId };
}

async function world() {
  const t = setupTest();
  const staff = await createUser(t, STAFF);
  const space = await createWorkspace(t, staff, "staffer", { kind: "personal" });
  const ada = await createUser(t, "ada@example.invalid");
  const adaSpace = await createWorkspace(t, ada, "ada", { kind: "personal" });
  return { t, staff, space, ada, adaSpace, console: asUser(t, staff) };
}

async function call(t: TestConvex, accessToken: string, set?: Record<string, unknown>) {
  const response = await gatewayPost(t, "/gateway/flags", { accessToken, ...(set ? { set } : {}) });
  expect(response.status).toBe(200);
  return ((await response.json()) as { answer: Record<string, any> | null }).answer;
}
const row = (t: TestConvex, flagId: string) => t.run((ctx) => ctx.db.query("featureFlags").withIndex("by_flag", (q) => q.eq("flagId", flagId)).first());
const up = { flag: "tex.sample", to: "people", why: "ready for testers", read: READ };

describe("who may set a flag from an AI connection", () => {
  test("a person who is not staff gets nothing, not even the list, though the connection carries the mark", async () => {
    const { t, ada, adaSpace } = await world();
    const { token } = await connect(t, adaSpace, ada, { mark: true });
    expect(await call(t, token)).toBeNull();
    expect(await call(t, token, up)).toBeNull();
    expect(await row(t, "tex.sample")).toBeNull();
  });

  test("somebody who stops being staff loses it at once", async () => {
    const { t, staff, space } = await world();
    const { token } = await connect(t, space, staff, { mark: true });
    process.env[ADMIN_EMAILS_ENV_VAR] = OTHER_STAFF;
    expect(await call(t, token, up)).toBeNull();
  });

  test("a staff write connection inherits flag access without Allow", async () => {
    const { t, staff, space, console } = await world();
    const { token, grantId } = await connect(t, space, staff);
    const listed = await call(t, token);
    expect(listed).toMatchObject({ status: "ok", allowed: true });
    expect(listed!.flags.map((f: { id: string }) => f.id)).toEqual(["tex.sample", "app.staff-first", "app.default-on", "app.guarded"]);
    expect((await console.query(api.functions.featureFlags.listFlags, {})).connections).toMatchObject([{ grantId, allowed: true }]);
    expect(await call(t, token, { flag: "tex.sample", to: "everyone" })).toMatchObject({ status: "set", was: "default" });
    expect(await row(t, "tex.sample")).toMatchObject({ mode: "everyone" });
  });

  test("read, capture and downgraded grants cannot write, even with an old Allow", async () => {
    const { t, staff, space } = await world();
    const { token, grantId } = await connect(t, space, staff, { mark: true });
    for (const scopes of [["context:read"], ["context:read", "context:capture"], ["context:capture"], []]) {
      await t.run((ctx) => ctx.db.patch(grantId, { scopes }));
      if (scopes.includes("context:read")) expect(await call(t, token)).toMatchObject({ allowed: false });
      else expect(await call(t, token)).toBeNull();
      expect((await call(t, token, up))?.status).not.toBe("set");
    }
    await t.run(async (ctx) => {
      await ctx.db.patch(grantId, { scopes: ["context:read", "context:write"] });
      const member = await ctx.db.query("workspaceMembers").withIndex("by_workspace_user", q => q.eq("workspaceId", space).eq("userId", staff)).unique();
      await ctx.db.patch(member!._id, { role: "member" });
    });
    expect(await call(t, token, up)).toMatchObject({ status: "not_allowed" });
    expect(await row(t, "tex.sample")).toBeNull();
  });

  test.each(["existing", "new"])("a staff connection with object access can list, set, stop and restore (%s)", async (age) => {
    const { t, staff, space, console } = await world();
    const { token, grantId } = await connect(t, space, staff);
    await t.run(async (ctx) => {
      if (age === "new") await ctx.db.patch(grantId, { flagChangesStopped: false });
      await ctx.db.insert("workspaceObjectHomes", { workspaceId: space, home: "bucket", since: 0, personAccess: "object", personAccessSince: 0 });
    });
    const allow = (allow: boolean) => console.mutation(api.functions.featureFlags.allowFlagConnection, { grantId, allow });
    expect(await call(t, token)).toMatchObject({ allowed: true });
    expect(await call(t, token, up)).toMatchObject({ status: "set" });
    await allow(false);
    expect(await call(t, token, { ...up, to: "off" })).toEqual({ status: "not_allowed" });
    await allow(true);
    expect(await call(t, token, { ...up, to: "off" })).toMatchObject({ status: "set" });
    expect(await t.run((ctx) => ctx.db.query("accessObjectOutbox").collect())).toEqual([]);
  });

  test("an unmarked sibling never hides Stop on a previously restored grant", async () => {
    const { t, staff, space, console } = await world();
    const sibling = await connect(t, space, staff);
    const restored = await connect(t, space, staff, { mark: true });
    await t.run(async (ctx) => {
      const actor = { actorUserId: staff, actorEmail: STAFF, at: Date.now() };
      for (const grantId of [sibling.grantId, restored.grantId]) {
        await ctx.db.insert("adminAuditEvents", { ...actor, action: "flag.connection_stopped", details: { grantId } });
      }
      await ctx.db.insert("adminAuditEvents", { ...actor, action: "flag.connection_allowed", details: { grantId: restored.grantId } });
    });
    const { connections } = await console.query(api.functions.featureFlags.listFlags, {});
    expect(connections.find((c) => c.grantId === sibling.grantId)?.allowed).toBe(false);
    expect(connections.find((c) => c.grantId === restored.grantId)?.allowed).toBe(true);
    expect(await call(t, restored.token, up)).toMatchObject({ status: "set" });
    await console.mutation(api.functions.featureFlags.allowFlagConnection, { grantId: restored.grantId, allow: false });
    expect(await call(t, restored.token, up)).toEqual({ status: "not_allowed" });
  });

  test("old grants on opposite sides of a full history agree with their Stop controls", async () => {
    const { t, staff, space, console } = await world();
    const old = await connect(t, space, staff);
    const recent = await connect(t, space, staff);
    await t.run(async (ctx) => {
      const at = Date.now() - 1000;
      await ctx.db.patch(old.grantId, { createdAt: at - 1000 });
      await ctx.db.insert("adminAuditEvents", { actorUserId: staff, actorEmail: STAFF, at: at - 500, action: "flag.connection_stopped", details: { grantId: old.grantId } });
      for (let i = 0; i < 1100; i++) {
        await ctx.db.insert("adminAuditEvents", { actorUserId: staff, actorEmail: STAFF, at, action: "flag.connection_stopped", details: { grantId: "other" } });
      }
    });
    const { connections } = await console.query(api.functions.featureFlags.listFlags, {});
    for (const [connection, allowed] of [[old, false], [recent, true]] as const) {
      expect(connections.find((c) => c.grantId === connection.grantId)?.allowed).toBe(allowed);
      expect(await call(t, connection.token)).toMatchObject({ allowed });
    }
    expect(await call(t, old.token, up)).toEqual({ status: "not_allowed" });
    expect(await call(t, recent.token, up)).toMatchObject({ status: "set" });
  });

  test("a Stop from before the change still holds beyond the recent trail", async () => {
    const { t, staff, space, console } = await world();
    const { token, grantId } = await connect(t, space, staff);
    await t.run(async (ctx) => {
      const actor = { actorUserId: staff, actorEmail: STAFF, at: Date.now() };
      await ctx.db.insert("adminAuditEvents", { ...actor, action: "flag.connection_stopped", details: { grantId } });
      for (let i = 0; i < 310; i++) await ctx.db.insert("adminAuditEvents", { ...actor, action: "flag.mode_set" });
    });
    expect((await console.query(api.functions.featureFlags.listFlags, {})).connections).toMatchObject([{ grantId, allowed: false }]);
    expect(await call(t, token, up)).toEqual({ status: "not_allowed" });
    await console.mutation(api.functions.featureFlags.allowFlagConnection, { grantId, allow: true });
    expect(await call(t, token, up)).toMatchObject({ status: "set" });
  });

  test("a bot's run, its helper's run, Tex and the app are refused, even carrying the mark", async () => {
    const { t, staff, space } = await world();
    for (const clientId of [`${BOT_RUNNER_CLIENT_PREFIX}workhorse`, `${BOT_RUNNER_CLIENT_PREFIX}workhorse.helper`, "context_texts", "context_console"]) {
      const { token, grantId } = await connect(t, space, staff, { clientId, mark: true });
      expect(await call(t, token, up), clientId).toBeNull();
      await t.run((ctx) => ctx.db.patch(grantId, { maySetFlags: undefined }));
      await expect(asUser(t, staff).mutation(api.functions.featureFlags.allowFlagConnection, { grantId, allow: true })).rejects.toThrow(/not a live AI connection/);
    }
    expect(await row(t, "tex.sample")).toBeNull();
  });

  test("a helper's pass is refused though the connection it works for is allowed", async () => {
    const { t, staff, space } = await world();
    const { token, grantId } = await connect(t, space, staff, { mark: true });
    const pass = `cxh_${"h".repeat(40)}`;
    await t.run(async (ctx) => {
      await ctx.db.insert("botHelpers", {
        helperId: "hlp_0123456789abcdef", parentGrantId: grantId, workspaceId: space, bot: "workhorse", botName: "Workhorse", name: "Claude", mail: "claude-via-workhorse-0123",
        note: "bots/workhorse/helpers/x.md", ticketExpiresAt: Date.now() + HOUR, hashedAccessToken: await hashToken(pass), expiresAt: Date.now() + HOUR, createdAt: Date.now(),
      });
    });
    expect(await call(t, pass)).toBeNull();
    expect(await call(t, pass, up)).toBeNull();
    expect(await call(t, token, up)).toMatchObject({ status: "set" });
  });

  test("a disconnected or expired connection, and an unknown token, are refused", async () => {
    const { t, staff, space } = await world();
    const { token, grantId } = await connect(t, space, staff, { mark: true });
    await t.run((ctx) => ctx.db.patch(grantId, { accessTokenExpiresAt: Date.now() - 1 }));
    expect(await call(t, token, up)).toBeNull();
    await t.run((ctx) => ctx.db.patch(grantId, { accessTokenExpiresAt: Date.now() + HOUR, status: "revoked" }));
    expect(await call(t, token, up)).toBeNull();
    expect(await call(t, `cat_${"z".repeat(40)}`, up)).toBeNull();
  });
});

describe("allowing a connection", () => {
  test("only its own person allows a connection; any staff member stops one; nobody else does either", async () => {
    const { t, staff, space, ada, adaSpace } = await world();
    const second = await createUser(t, OTHER_STAFF);
    await createWorkspace(t, second, "second", { kind: "personal" });
    const { token, grantId } = await connect(t, space, staff);
    const allow = (who: Id<"users">, id: Id<"oauthGrants">, on: boolean) => asUser(t, who).mutation(api.functions.featureFlags.allowFlagConnection, { grantId: id, allow: on });

    await allow(staff, grantId, false);
    await expect(allow(second, grantId, true)).rejects.toThrow(/not a live AI connection/);
    await expect(allow(ada, grantId, true)).rejects.toThrow();
    const hers = await connect(t, adaSpace, ada);
    await expect(allow(ada, hers.grantId, true)).rejects.toThrow();
    expect(await call(t, token, up)).toEqual({ status: "not_allowed" });

    await allow(staff, grantId, true);
    expect(await call(t, token, up)).toMatchObject({ status: "set" });
    await expect(allow(ada, grantId, false)).rejects.toThrow();
    await allow(second, grantId, false);
    expect(await call(t, token, { ...up, to: "off" })).toEqual({ status: "not_allowed" });
    const trail = await t.run((ctx) => ctx.db.query("adminAuditEvents").collect());
    expect(trail.map((r) => r.action)).toEqual(["flag.connection_stopped", "flag.connection_allowed", "flag.mode_set", "flag.connection_stopped"]);
  });

  test("stopping one connection leaves the other usable and does not expose unrelated accounts", async () => {
    const { t, staff, space, console } = await world();
    const second = await createUser(t, OTHER_STAFF);
    const secondSpace = await createWorkspace(t, second, "second", { kind: "personal" });
    const one = await connect(t, space, staff, { clientName: "Claude" });
    const two = await connect(t, space, staff, { clientName: "ChatGPT" });
    await connect(t, space, staff, { clientId: `${BOT_RUNNER_CLIENT_PREFIX}workhorse` });
    await connect(t, secondSpace, second, { clientName: "Not shown" });
    await connect(t, secondSpace, second, { clientName: "Shown", mark: true });
    await console.mutation(api.functions.featureFlags.allowFlagConnection, { grantId: one.grantId, allow: false });
    expect(await call(t, two.token, up)).toMatchObject({ status: "set" });
    const { connections } = await console.query(api.functions.featureFlags.listFlags, {});
    expect(connections.map((c) => [c.name, c.mine, c.allowed]).sort()).toEqual([["ChatGPT", true, true], ["Claude", true, false], ["Shown", false, true]]);
  });
});

describe("the console's hold on connections", () => {
  test("old disconnected connections never hide one that may set flags, and its Stop works", async () => {
    const { t, staff, space, console } = await world();
    for (let i = 0; i < 205; i += 1) {
      const { grantId } = await connect(t, space, staff, { clientId: `mcp_a_${String(i).padStart(4, "0")}`, mark: true });
      await t.run((ctx) => ctx.db.patch(grantId, { status: "revoked" }));
    }
    const live = await connect(t, space, staff, { clientId: "mcp_z_live", clientName: "Live", mark: true });
    const waiting = await connect(t, space, staff, { clientId: "mcp_z_waiting", clientName: "Waiting" });
    const { connections } = await console.query(api.functions.featureFlags.listFlags, {});
    expect(connections.map((c) => [c.grantId, c.allowed])).toEqual(expect.arrayContaining([[live.grantId, true], [waiting.grantId, true]]));
    expect(connections).toHaveLength(2);
    await console.mutation(api.functions.featureFlags.allowFlagConnection, { grantId: live.grantId, allow: false });
    expect(await call(t, live.token, up)).toEqual({ status: "not_allowed" });
  });

  test("an active connection beyond the owner’s Stop controls cannot change a flag", async () => {
    const { t, staff, space } = await world();
    for (let i = 0; i < 200; i++) await connect(t, space, staff, { clientId: `mcp_a_${i}` });
    const last = await connect(t, space, staff, { clientId: "mcp_z_last" });
    expect(await call(t, last.token, up)).toEqual({ status: "not_allowed" });
    expect(await row(t, up.flag)).toBeNull();
  });

  test("a disconnected connection cannot be allowed", async () => {
    const { t, staff, space, console } = await world();
    const { grantId } = await connect(t, space, staff);
    await t.run((ctx) => ctx.db.patch(grantId, { status: "revoked" }));
    await expect(console.mutation(api.functions.featureFlags.allowFlagConnection, { grantId, allow: true })).rejects.toThrow(/not a live AI connection/);
    expect((await t.run((ctx) => ctx.db.get(grantId)))!.maySetFlags).toBeUndefined();
  });

  test("a Stop still applies after losing and regaining staff membership", async () => {
    const { t, staff, space, console } = await world();
    const { token, grantId } = await connect(t, space, staff);
    await console.mutation(api.functions.featureFlags.allowFlagConnection, { grantId, allow: false });
    process.env[ADMIN_EMAILS_ENV_VAR] = OTHER_STAFF;
    expect(await call(t, token)).toBeNull();
    process.env[ADMIN_EMAILS_ENV_VAR] = STAFF;
    expect(await call(t, token, up)).toEqual({ status: "not_allowed" });
  });
});

describe("what an allowed connection can do", () => {
  test("it sets a known flag's mode and nothing else, and the person object is told at once", async () => {
    const { t, staff, space } = await world();
    const { token } = await connect(t, space, staff, { mark: true });
    for (const flag of ["tex.nothing", "", "toString", "__proto__"]) {
      expect(await call(t, token, { ...up, flag }), flag).toEqual({ status: "refused", message: "There is no such flag." });
    }
    for (const to of ["on", "", "EVERYONE"]) expect(await call(t, token, { ...up, to })).toMatchObject({ status: "refused" });
    expect(await t.run((ctx) => ctx.db.query("featureFlags").collect())).toEqual([]);

    expect(await call(t, token, { flag: "app.default-on", to: "off", why: "it breaks sign-up" })).toMatchObject({ status: "set", was: "default", flag: { set: "off", onFor: "off" } });
    expect(await t.run((ctx) => flagsFor(ctx, staff))).not.toContain("app.default-on");
    const pushes = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(pushes.some((p) => /reconcile/.test(p.name))).toBe(true);
    expect(await call(t, token, { flag: "app.default-on", to: "off", why: "again" })).toMatchObject({ status: "unchanged" });
    expect(await call(t, token, { flag: "app.default-on", to: "default" })).toMatchObject({ status: "set", was: "off" });
    expect(await row(t, "app.default-on")).toBeNull();
  });

  test("a guarded flag can go straight to everyone with audit, undo and Stop", async () => {
    const { t, staff, space, console } = await world();
    const { token, grantId } = await connect(t, space, staff);
    const flag = "app.guarded";
    const ask = { flag, to: "everyone", why: "launch" };
    expect(await call(t, token, ask)).toMatchObject({ status: "set", flag: { id: flag, guarded: true, set: "everyone" } });
    const [change] = (await console.query(api.functions.featureFlags.listFlags, {})).changes;
    expect(change).toMatchObject({ flagId: flag, connection: "Claude", why: ask.why, undo: "default" });
    await console.mutation(api.functions.featureFlags.setFlagMode, { flagId: flag, mode: "default", undoes: change!.id });
    expect(await row(t, flag)).toBeNull();

    expect(await call(t, token, { ...ask, to: "everyone", override: "Ada: checked in preview" })).toMatchObject({ status: "set" });
    expect(await call(t, token, { flag, to: "off", why: "rollback" })).toMatchObject({ status: "set", was: "everyone" });
    expect(await call(t, token, { ...ask, to: "default" })).toMatchObject({ status: "set", was: "off" });
    await console.mutation(api.functions.featureFlags.allowFlagConnection, { grantId, allow: false });
    expect(await call(t, token, ask)).toEqual({ status: "not_allowed" });
    expect(await row(t, flag)).toBeNull();
  });

  test("the real flags that change who can reach something are guarded", async () => {
    const { FLAGS } = await vi.importActual<typeof import("@context/shared/src/flags.cjs")>("@context/shared/src/flags.cjs");
    // A flag launched or removed since is no longer listed, and that is fine; take its id out here too.
    for (const id of ["tex.group-rule-a", "files.tree-copy-stopped", "files.privacy-from-object", "files.share-cards-in-objects", "shares.shared-with-me-in-objects", "notes.app-visibility-in-objects", "mail.in-notes", "app.browser-copy", "tex.mail-arrived"]) {
      if (FLAGS[id] !== undefined) expect(FLAGS[id]!.guarded, id).toBe(true);
    }
  });

  test("every new flag is checked for sensitive effects", async () => {
    // A new flag is either `guarded: true` in flags.cjs or added here by
    // somebody who checked that it changes nobody's reach, no money and nothing setting it back leaves changed.
    const { FLAGS } = await vi.importActual<typeof import("@context/shared/src/flags.cjs")>("@context/shared/src/flags.cjs");
    const safe = [
      "runner.helper-classes", "runner.session-diagnostics",
      "tex.invite-confirm",
      "mail.agent-mail-app", "pages.context-style", "onboarding.text-tex", "urls.clean-urls",
      "mcp.mail-footer-markdown", "mcp.review-sheet-once", "mcp.review-candidates-only",
      "mcp.authority-markdown-reads", "mcp.fetch-one-hop", "mcp.check-sweep-behind", "mcp.orient-batched-reads",
      "mcp.orient-narrow-listing", "mcp.waiting-prefetch",
      "app.instant-pages", "app.quiet-note-bar", "app.page-return-memory", "app.folder-read-queue",
      "mobile.small-page-fixes", "projects.rebuilt-pages",
      "files.offline-single-send",
      "notes.linked-create",
    ];
    expect(Object.keys(FLAGS).filter((id) => !FLAGS[id]!.guarded && !safe.includes(id))).toEqual([]);
  });

  test("a list too long to name one by one is pushed to everyone switched, so nobody on it is missed", async () => {
    const { t, staff, space } = await world();
    const { token } = await connect(t, space, staff, { mark: true });
    const pushed = () => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((p) => /flagObjects/.test(p.name)).map((p) => (/reconcile/.test(p.name) ? "everyone" : "people")));
    const add = (count: number) => t.run(async (ctx) => {
      for (let i = 0; i < count; i += 1) await ctx.db.insert("featureFlagPeople", { flagId: "tex.sample", userId: staff, addedAt: 0, addedBy: staff });
    });
    await add(PUSH_MAX);
    await call(t, token, up);
    expect(await pushed()).toEqual(["people"]);
    await add(1);
    await call(t, token, { ...up, to: "off" });
    expect(await pushed()).toEqual(["people", "everyone"]);
  });

  test("the console names the person, the connection and the reason, and puts the flag back to exactly what it was", async () => {
    const { t, staff, space, console } = await world();
    const { token, grantId } = await connect(t, space, staff, { clientName: "Claude\n  for work", mark: true });
    await call(t, token, up);
    const event = (await t.run((ctx) => ctx.db.query("adminAuditEvents").collect()))[0]!;
    expect(event).toMatchObject({ actorUserId: staff, actorEmail: STAFF, action: "flag.mode_set", subject: "tex.sample", details: { from: "default", mode: "people", connection: "Claude for work", grantId, why: up.why, read: READ } });
    expect(JSON.stringify(event)).not.toContain(token);

    const [change] = (await console.query(api.functions.featureFlags.listFlags, {})).changes;
    expect(change).toMatchObject({ flagId: "tex.sample", from: "default", to: "people", who: "@staffer", connection: "Claude for work", why: up.why, undo: "default", undoEveryone: false });
    await console.mutation(api.functions.featureFlags.setFlagMode, { flagId: "tex.sample", mode: change!.undo!, undoes: change!.id });
    expect(await row(t, "tex.sample")).toBeNull();
    const after = (await console.query(api.functions.featureFlags.listFlags, {})).changes;
    expect(after.map((c) => [c.connection, c.undo])).toEqual([[null, "people"], ["Claude for work", null]]);

    // Undoing back to a default that is on for everyone says so, so the console asks first.
    await call(t, token, { flag: "app.default-on", to: "off", why: "it breaks sign-up" });
    expect((await console.query(api.functions.featureFlags.listFlags, {})).changes[0]).toMatchObject({ undo: "default", undoEveryone: true });
  });

  test("a page that is behind can't undo over somebody else's newer change, even one that reads the same", async () => {
    const { t, staff, space, console } = await world();
    const { token } = await connect(t, space, staff, { mark: true });
    const flagId = "app.default-on";
    const set = (mode: "off" | "people", undoes?: Id<"adminAuditEvents">) => console.mutation(api.functions.featureFlags.setFlagMode, { flagId, mode, ...(undoes ? { undoes } : {}) });
    const listed = async () => (await console.query(api.functions.featureFlags.listFlags, {})).changes;
    await call(t, token, { flag: flagId, to: "off", why: "it breaks sign-up" });
    const [stale] = await listed();
    const undo = () => console.mutation(api.functions.featureFlags.setFlagMode, { flagId, mode: stale!.undo!, undoes: stale!.id });
    await set("people");
    await expect(undo()).rejects.toThrow(/has changed since/);
    expect((await row(t, flagId))!.mode).toBe("people");
    // Off again reads as the page shows it, and is still a newer change.
    await set("off");
    await expect(undo()).rejects.toThrow(/has changed since/);
    expect((await listed()).map((c) => c.undo)).toEqual(["people", null, null]);

    // The newest change, on a flag that no longer reads it (a row changed outside this path), can't be undone either.
    const [newest] = await listed();
    await t.run(async (ctx) => ctx.db.patch((await ctx.db.query("featureFlags").withIndex("by_flag", (q) => q.eq("flagId", flagId)).first())!._id, { mode: "everyone" }));
    await expect(set("people", newest!.id)).rejects.toThrow(/has changed since/);
    expect((await listed()).map((c) => c.undo)).toEqual([null, null, null]);
    // Nor to anything but what the change came from.
    await set("off");
    await expect(set("people", (await listed())[0]!.id)).rejects.toThrow(/has changed since/);
  });
});
