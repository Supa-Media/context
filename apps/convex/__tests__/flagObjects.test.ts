/**
 * Feature flags reaching the person objects (`functions/flagObjects.ts`, `apps/mcp/src/workspaceStore/personFlags.js`):
 * a change staff make is pushed at once to the people it touches, through the gateway's real door into real person
 * objects; the hourly reconcile writes only where a set moved; and a person not yet answered by their object gets
 * their set in the control plane's session instead.
 *
 * Sabotage (temporary local edits, reverted): dropping `pushTo` from `addFlagPerson` fails "is pushed at once";
 * `onlyIfMoved` ignored in `pushPersonFlags` fails "writes only where the set moved"; leaving `flags` out of
 * `/gateway/session` fails the last test; a refused write counted as written fails "keeps a later write".
 */

import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@context/shared/src/flags.cjs", async (importOriginal) => {
  const real = await importOriginal<typeof import("@context/shared/src/flags.cjs")>();
  const FLAGS = {
    "tex.sample": { label: "Sample", description: "A flag for this test.", added: "2026-11-01", expires: "2099-01-01" },
    "tex.staff": { label: "Staff", description: "On for staff in code.", added: "2026-11-01", expires: "2099-01-01", staff: true },
  };
  return { ...real, FLAGS, LAUNCHED_FLAGS_OLD_APPS_ASK: [], isFlagId: (value: unknown) => typeof value === "string" && value in FLAGS };
});

import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { handleWorkspaceStoreDoor } from "../../mcp/src/workspaceStore/door.js";
import { serveWorkspaceStore } from "../../mcp/src/workspaceStore/serve.js";
import { workspaceRows } from "../../mcp/src/workspaceStore/rows.js";
import { personRows } from "../../mcp/src/workspaceStore/personRows.js";
import { TEST_GATEWAY_SECRET, createUser, createWorkspace, gatewayPost, setupTest, type TestConvex } from "./fixtures.helpers";
import { ACCESS_A, bodyOf, twoConnectedTenants } from "./controlPlane/fixtures.helpers";
import { withSession } from "./session.helpers";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const GATEWAY = "https://gateway.example.invalid";
const STAFF = "staff@example.invalid";

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...binds: unknown[]) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...(binds as never[]));
        return { toArray: () => all };
      }
      statement.run(...(binds as never[]));
      return { toArray: () => [] };
    },
  };
}

let previous: string | undefined;
beforeEach(() => {
  previous = process.env[ADMIN_EMAILS_ENV_VAR];
  process.env[ADMIN_EMAILS_ENV_VAR] = STAFF;
});
afterEach(() => {
  if (previous === undefined) delete process.env[ADMIN_EMAILS_ENV_VAR];
  else process.env[ADMIN_EMAILS_ENV_VAR] = previous;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Real person objects behind the gateway's real door, counting each flags write. */
function objects(t: TestConvex) {
  const stores = new Map<string, { rows: ReturnType<typeof workspaceRows>; person: ReturnType<typeof personRows> }>();
  const env = {
    GATEWAY_SECRET: TEST_GATEWAY_SECRET,
    WORKSPACE_STORE: {
      idFromName: (name: string) => name,
      get: (name: string) => {
        if (!stores.has(name)) {
          const sql = durableSql();
          stores.set(name, { rows: workspaceRows(sql), person: personRows(sql) });
        }
        const held = stores.get(name)!;
        return { fetch: (request: Request) => serveWorkspaceStore(held, request) };
      },
    },
  };
  const controlPlane = {
    async openTexStoreTicket(ticket: string) {
      const response = await gatewayPost(t, "/gateway/tex-store/open", { ticket });
      return ((await response.json()) as { opened: { workspaceId: string; owners: string[] } | null }).opened;
    },
  };
  let writes = 0;
  let losing = false;
  vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (!String(url).startsWith(`${GATEWAY}/internal/workspace-store`)) throw new Error(`unexpected fetch ${url}`);
    if (decodeURIComponent(new Headers(init.headers).get("x-tex-call") ?? "").includes("person.flags.put")) writes += 1;
    const answer = await handleWorkspaceStoreDoor(new Request(url, init), env, { controlPlane });
    // The object did what it was asked, and nobody hears.
    if (losing) throw new Error("the answer was lost");
    return answer;
  });
  return {
    flagsOf: (workspaceId: Id<"workspaces">) => (stores.get(`workspace:${workspaceId}`)?.person as unknown as { flags: { ids(): string[] } } | undefined)?.flags.ids() ?? null,
    writes: () => writes,
    loseAnswers: (on: boolean) => void (losing = on),
    /** A write already in the object, stamped `at`. */
    hold: (workspaceId: Id<"workspaces">, record: { flags: string[]; at: number }) =>
      (stores.get(`workspace:${workspaceId}`)!.person as unknown as { flags: { put(record: object): void } }).flags.put(record),
  };
}

/** A person whose access their object decides. */
async function switchedPerson(t: TestConvex, email: string, slug: string) {
  const userId = await createUser(t, email);
  const workspaceId = await createWorkspace(t, userId, slug);
  await t.run(async (ctx) => {
    const row = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
    if (row === null) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "bucket", since: 1, personAccess: "object" } as never);
    else await ctx.db.patch(row._id, { personAccess: "object" });
  });
  return { userId, workspaceId };
}

/** Run the flag pushes the last change scheduled, by hand, and drop them from the queue. */
async function runPushes(t: TestConvex) {
  const jobs = await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect());
  for (const job of jobs) {
    if (job.state.kind !== "pending") continue;
    if (job.name.includes("flagObjects:pushPeople")) await t.action(internal.functions.flagObjects.pushPeople, job.args[0] as never);
    else if (job.name.includes("flagObjects:reconcile")) await t.action(internal.functions.flagObjects.reconcile, job.args[0] as never);
    else continue;
    await t.run(async (ctx) => await ctx.scheduler.cancel(job._id));
  }
}

describe("flags in person objects", () => {
  // Scheduled pushes wait for `runPushes` (or are dropped, to stand for a lost push), never run on their own.
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout"] }));
  afterEach(() => void vi.useRealTimers());

  test("a change is pushed at once to the person it touches, and taken back the same way", async () => {
    const t = setupTest();
    const staff = withSession(t, await createUser(t, STAFF));
    const ada = await switchedPerson(t, "ada@example.invalid", "ada");
    const bo = await switchedPerson(t, "bo@example.invalid", "bo");
    const world = objects(t);

    await staff.mutation(api.functions.featureFlags.setFlagMode, { flagId: "tex.sample", mode: "people" });
    await staff.mutation(api.functions.featureFlags.addFlagPerson, { flagId: "tex.sample", who: "ada@example.invalid" });
    await runPushes(t);
    expect(world.flagsOf(ada.workspaceId)).toEqual(["tex.sample"]);
    expect(world.flagsOf(bo.workspaceId)).toBeNull();

    await staff.mutation(api.functions.featureFlags.removeFlagPerson, { flagId: "tex.sample", userId: ada.userId });
    await runPushes(t);
    expect(world.flagsOf(ada.workspaceId)).toEqual([]);
  });

  test("a group's members, and everyone when a flag goes to or from everyone", async () => {
    const t = setupTest();
    const staff = withSession(t, await createUser(t, STAFF));
    const ada = await switchedPerson(t, "ada@example.invalid", "ada");
    const bo = await switchedPerson(t, "bo@example.invalid", "bo");
    const world = objects(t);
    const groupId = await staff.mutation(api.functions.featureFlags.createTesterGroup, { name: "Dogfood" });
    await staff.mutation(api.functions.featureFlags.addGroupPerson, { groupId, who: "bo@example.invalid" });
    await staff.mutation(api.functions.featureFlags.setFlagMode, { flagId: "tex.sample", mode: "people" });
    await staff.mutation(api.functions.featureFlags.addFlagGroup, { flagId: "tex.sample", groupId });
    await runPushes(t);
    expect(world.flagsOf(bo.workspaceId)).toEqual(["tex.sample"]);

    await staff.mutation(api.functions.featureFlags.setFlagMode, { flagId: "tex.sample", mode: "everyone" });
    await runPushes(t);
    expect([world.flagsOf(ada.workspaceId), world.flagsOf(bo.workspaceId)]).toEqual([["tex.sample"], ["tex.sample"]]);

    await staff.mutation(api.functions.featureFlags.setFlagMode, { flagId: "tex.sample", mode: "off" });
    await runPushes(t);
    expect([world.flagsOf(ada.workspaceId), world.flagsOf(bo.workspaceId)]).toEqual([[], []]);
  });

  /** Staff on no list, whose object already holds the flag the code gives them. */
  async function staffHolding() {
    const t = setupTest();
    const admin = await switchedPerson(t, STAFF, "grace");
    const world = objects(t);
    await t.action(internal.functions.flagObjects.reconcile, {});
    expect(world.flagsOf(admin.workspaceId)).toEqual(["tex.staff"]);
    const set = async (mode: "off" | "people") => {
      await withSession(t, admin.userId).mutation(api.functions.featureFlags.setFlagMode, { flagId: "tex.staff", mode });
      await runPushes(t);
      return world.flagsOf(admin.workspaceId);
    };
    return { set };
  }

  test("a flag on for staff in code, with no row, is taken from staff at once when it is set to off", async () => {
    const { set } = await staffHolding();
    expect(await set("off")).toEqual([]);
  });

  test("a flag on for staff in code follows its row between people and off at once, for staff on no list", async () => {
    const { set } = await staffHolding();
    expect(await set("people")).toEqual(["tex.staff"]);
    expect(await set("off")).toEqual([]);
    expect(await set("people")).toEqual(["tex.staff"]);
  });

  test("the hourly reconcile writes only where the set moved", async () => {
    const t = setupTest();
    const staff = withSession(t, await createUser(t, STAFF));
    const ada = await switchedPerson(t, "ada@example.invalid", "ada");
    await switchedPerson(t, "bo@example.invalid", "bo");
    const world = objects(t);
    // A first pass writes everyone once (no set pushed yet), and a second writes nobody.
    await t.action(internal.functions.flagObjects.reconcile, {});
    const first = world.writes();
    expect(first).toBe(2);
    const needsCheck = () => t.query(internal.functions.flagObjects.switchedPeople, { after: null, limit: 50, skipCurrent: true });
    expect(await needsCheck()).toEqual({ userIds: [], same: 2, next: null });
    expect(await t.action(internal.functions.flagObjects.reconcile, {})).toMatchObject({ same: 2, pushed: 0 });
    expect(world.writes()).toBe(first);
    // A change whose push was lost is caught by the next pass.
    await staff.mutation(api.functions.featureFlags.setFlagMode, { flagId: "tex.sample", mode: "people" });
    await staff.mutation(api.functions.featureFlags.addFlagPerson, { flagId: "tex.sample", who: "ada@example.invalid" });
    expect(await needsCheck()).toEqual({ userIds: [ada.userId], same: 1, next: null });
    expect(await t.action(internal.functions.flagObjects.reconcile, {})).toMatchObject({ same: 1, pushed: 1 });
    expect(world.writes()).toBe(first + 1);
    expect(world.flagsOf(ada.workspaceId)).toEqual(["tex.sample"]);
  });
});

describe("a walk that writes everybody (`all`)", () => {
  const walk = (t: TestConvex) => t.action(internal.functions.flagObjects.reconcile, { all: true });

  test("with no gateway address, everybody with a set counts as failed", async () => {
    const t = setupTest();
    const admin = await switchedPerson(t, STAFF, "grace");
    await switchedPerson(t, "ada@example.invalid", "ada");
    const world = objects(t);
    await walk(t);
    vi.stubEnv("STORAGE_MOVER_ORIGIN", "");
    expect(await walk(t)).toMatchObject({ pushed: 0, same: 0, failed: 2 });
    expect(world.flagsOf(admin.workspaceId)).toEqual(["tex.staff"]);
  });

  test("an object that keeps a later write counts as failed, and the refused set is not recorded", async () => {
    const t = setupTest();
    const admin = await switchedPerson(t, STAFF, "grace");
    const world = objects(t);
    await walk(t);
    world.hold(admin.workspaceId, { flags: ["tex.sample"], at: Date.now() + 60_000 });
    const recorded = () => t.query(internal.functions.flagObjects.flagSetFor, { userId: admin.userId });
    const before = (await recorded())?.pushed;
    const staff = withSession(t, admin.userId);
    await staff.mutation(api.functions.featureFlags.setFlagMode, { flagId: "tex.staff", mode: "off" });
    expect(await walk(t)).toMatchObject({ pushed: 0, failed: 1 });
    expect(world.flagsOf(admin.workspaceId)).toEqual(["tex.sample"]);
    expect((await recorded())?.pushed).toBe(before);
  });
});

test("/gateway/session carries the acting person's flags, and nobody else's", async () => {
  const { t } = await twoConnectedTenants();
  const staff = withSession(t, await createUser(t, STAFF));
  const flagsNow = async () => ((await bodyOf(await gatewayPost(t, "/gateway/session", { accessToken: ACCESS_A }))) as { session: { flags: string[] } }).session.flags;
  expect(await flagsNow()).toEqual([]);
  await staff.mutation(api.functions.featureFlags.setFlagMode, { flagId: "tex.sample", mode: "people" });
  await staff.mutation(api.functions.featureFlags.addFlagPerson, { flagId: "tex.sample", who: "bob@example.invalid" });
  expect(await flagsNow()).toEqual([]);
  await staff.mutation(api.functions.featureFlags.addFlagPerson, { flagId: "tex.sample", who: "alice@example.invalid" });
  expect(await flagsNow()).toEqual(["tex.sample"]);
});
