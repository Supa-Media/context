/**
 * Feature flags reaching the person objects (`functions/flagObjects.ts`, `apps/mcp/src/workspaceStore/personFlags.js`):
 * a change staff make is pushed at once to the people it touches, through the gateway's real door into real person
 * objects; the hourly reconcile writes only where a set moved; and a person not yet answered by their object gets
 * their set in the control plane's session instead.
 *
 * Sabotage (temporary local edits, reverted): dropping `pushTo` from `addFlagPerson` fails "is pushed at once";
 * `onlyIfMoved` ignored in `pushPersonFlags` fails "writes only where the set moved"; leaving `flags` out of
 * `/gateway/session` fails the last test. For the check-in off switch:
 * `switchedOff` answering false, or dropped from `flagsFor` alone, fails "taken from staff" and "wins over a console
 * row"; `chain` ignored fails "walked page by page"; the walk without `all`
 * fails "an answer lost"; a refused write counted as written fails "keeps a later write".
 */

import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@context/shared/src/flags.cjs", async (importOriginal) => {
  const real = await importOriginal<typeof import("@context/shared/src/flags.cjs")>();
  const FLAGS = {
    "tex.sample": { label: "Sample", description: "A flag for this test.", added: "2026-11-01", expires: "2099-01-01" },
    "tex.staff": { label: "Staff", description: "On for staff in code.", added: "2026-11-01", expires: "2099-01-01", staff: true },
    "mcp.orient-check-once": { label: "Once", description: "A check-in flag.", added: "2026-11-01", expires: "2099-01-01" },
    "mcp.orient-one-trip-check": { label: "One trip", description: "A check-in flag.", added: "2026-11-01", expires: "2099-01-01" },
  };
  return { ...real, FLAGS, LAUNCHED_FLAGS_OLD_APPS_ASK: [], isFlagId: (value: unknown) => typeof value === "string" && value in FLAGS };
});

import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { CHECK_ONCE_OFF_ENV_VAR, ONE_TRIP_OFF_ENV_VAR, flagMode, flagOnFor, switchedOff } from "../functions/lib/featureFlags";
import { FLAGS } from "@context/shared/src/flags.cjs";
import { handleWorkspaceStoreDoor } from "../../mcp/src/workspaceStore/door.js";
import { serveWorkspaceStore } from "../../mcp/src/workspaceStore/serve.js";
import { workspaceRows } from "../../mcp/src/workspaceStore/rows.js";
import { personRows } from "../../mcp/src/workspaceStore/personRows.js";
import { TEST_GATEWAY_SECRET, createUser, createWorkspace, gatewayPost, setupTest, type TestConvex } from "./fixtures.helpers";
import { ACCESS_A, bodyOf, twoConnectedTenants } from "./controlPlane/fixtures.helpers";
import { withSession } from "./session.helpers";
import { PUSH_BATCH } from "../functions/flagObjects";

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
    await t.action(internal.functions.flagObjects.reconcile, {});
    expect(world.writes()).toBe(first);
    // A change whose push was lost is caught by the next pass.
    await staff.mutation(api.functions.featureFlags.setFlagMode, { flagId: "tex.sample", mode: "people" });
    await staff.mutation(api.functions.featureFlags.addFlagPerson, { flagId: "tex.sample", who: "ada@example.invalid" });
    await t.action(internal.functions.flagObjects.reconcile, {});
    expect(world.writes()).toBe(first + 1);
    expect(world.flagsOf(ada.workspaceId)).toEqual(["tex.sample"]);
  });
});

describe("the check-in off switch (scripts/check-in-flags-off.mjs)", () => {
  const [TRIP, ONCE] = ["mcp.orient-one-trip-check", "mcp.orient-check-once"];
  const AT = "2026-12-24T19:30:00.000Z";
  const list = FLAGS as Record<string, { staff?: boolean }>;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    for (const id of [ONCE, TRIP]) list[id]!.staff = true;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const id of [ONCE, TRIP]) delete list[id]!.staff;
  });
  /** As the script walks: everybody written, whatever an earlier push recorded. */
  const walk = (t: TestConvex, after: string | null = null) => t.action(internal.functions.flagObjects.reconcile, { after, all: true, chain: false });

  test("off is taken from staff's object in one walk, the other flag stays, and clear gives it back", async () => {
    const t = setupTest();
    const admin = await switchedPerson(t, STAFF, "grace");
    await switchedPerson(t, "ada@example.invalid", "ada");
    const world = objects(t);
    await walk(t);
    expect(world.flagsOf(admin.workspaceId)).toEqual([ONCE, TRIP, "tex.staff"]);

    vi.stubEnv(CHECK_ONCE_OFF_ENV_VAR, AT);
    expect(await walk(t)).toMatchObject({ pushed: 2, same: 0, failed: 0, next: null });
    expect(world.flagsOf(admin.workspaceId)).toEqual([TRIP, "tex.staff"]);

    vi.stubEnv(CHECK_ONCE_OFF_ENV_VAR, "");
    expect(await walk(t)).toMatchObject({ pushed: 2, failed: 0 });
    expect(world.flagsOf(admin.workspaceId)).toEqual([ONCE, TRIP, "tex.staff"]);
  });

  test("it wins over a console row, says off in the console, and a console Off outlives a clear", async () => {
    const t = setupTest();
    const adminId = await createUser(t, STAFF);
    const staff = withSession(t, adminId);
    const consoleMode = async () => (await staff.query(api.functions.featureFlags.listFlags, {})).flags.find((flag) => flag.id === ONCE)?.mode;
    await staff.mutation(api.functions.featureFlags.setFlagMode, { flagId: ONCE, mode: "everyone" });
    expect(await consoleMode()).toBe("everyone");

    vi.stubEnv(CHECK_ONCE_OFF_ENV_VAR, AT);
    expect(await consoleMode()).toBe("off");
    expect(await t.run((ctx) => flagMode(ctx, ONCE))).toBe("off");
    expect(await t.run((ctx) => flagOnFor(ctx, adminId, ONCE))).toBe(false);
    expect(await staff.query(api.functions.featureFlags.myFlags, {})).toEqual([TRIP, "tex.staff"]);

    await staff.mutation(api.functions.featureFlags.setFlagMode, { flagId: ONCE, mode: "off" });
    vi.stubEnv(CHECK_ONCE_OFF_ENV_VAR, "");
    expect(await staff.query(api.functions.featureFlags.myFlags, {})).toEqual([TRIP, "tex.staff"]);
  });

  test("each setting holds its own flag off, and no other flag", async () => {
    const t = setupTest();
    const staff = withSession(t, await createUser(t, STAFF));
    const mine = () => staff.query(api.functions.featureFlags.myFlags, {});
    expect(await mine()).toEqual([ONCE, TRIP, "tex.staff"]);
    vi.stubEnv(ONE_TRIP_OFF_ENV_VAR, AT);
    expect(await mine()).toEqual([ONCE, "tex.staff"]);
    vi.stubEnv(CHECK_ONCE_OFF_ENV_VAR, AT);
    expect(await mine()).toEqual(["tex.staff"]);
    expect([ONCE, TRIP, "tex.staff", "tex.sample"].map((id) => switchedOff(id))).toEqual([true, true, false, false]);
  });

  test("with no gateway address, staff who still hold the flag count as failed", async () => {
    const t = setupTest();
    const admin = await switchedPerson(t, STAFF, "grace");
    await switchedPerson(t, "ada@example.invalid", "ada");
    const world = objects(t);
    await walk(t);
    vi.stubEnv(CHECK_ONCE_OFF_ENV_VAR, AT);
    vi.stubEnv("STORAGE_MOVER_ORIGIN", "");
    expect(await walk(t)).toMatchObject({ pushed: 0, same: 0, failed: 2 });
    expect(world.flagsOf(admin.workspaceId)).toContain(ONCE);
  });

  test("an answer lost while the flag went on doesn't leave it on: the walk writes the object, not the record", async () => {
    const t = setupTest();
    for (const id of [ONCE, TRIP]) delete list[id]!.staff;
    const admin = await switchedPerson(t, STAFF, "grace");
    const world = objects(t);
    await walk(t);
    expect(world.flagsOf(admin.workspaceId)).toEqual(["tex.staff"]);

    // The flags go on for staff. The hourly push is saved in the object and its answer is lost.
    for (const id of [ONCE, TRIP]) list[id]!.staff = true;
    world.loseAnswers(true);
    expect(await t.action(internal.functions.flagObjects.reconcile, {})).toMatchObject({ pushed: 0, failed: 1 });
    world.loseAnswers(false);
    expect(world.flagsOf(admin.workspaceId)).toEqual([ONCE, TRIP, "tex.staff"]);

    // Both off: the wanted set is again the one last recorded, so the hourly walk sees nothing to write.
    vi.stubEnv(CHECK_ONCE_OFF_ENV_VAR, AT);
    vi.stubEnv(ONE_TRIP_OFF_ENV_VAR, AT);
    expect(await t.action(internal.functions.flagObjects.reconcile, {})).toMatchObject({ pushed: 0, same: 1, failed: 0 });
    expect(world.flagsOf(admin.workspaceId)).toContain(ONCE);

    expect(await walk(t)).toMatchObject({ pushed: 1, failed: 0 });
    expect(world.flagsOf(admin.workspaceId)).toEqual(["tex.staff"]);
  });

  test("an object that keeps a later write counts as failed, and the refused set is not recorded", async () => {
    const t = setupTest();
    const admin = await switchedPerson(t, STAFF, "grace");
    const world = objects(t);
    await walk(t);
    world.hold(admin.workspaceId, { flags: [ONCE], at: Date.now() + 60_000 });
    const recorded = () => t.query(internal.functions.flagObjects.flagSetFor, { userId: admin.userId });
    const before = (await recorded())?.pushed;
    vi.stubEnv(CHECK_ONCE_OFF_ENV_VAR, AT);
    expect(await walk(t)).toMatchObject({ pushed: 0, failed: 1 });
    expect(world.flagsOf(admin.workspaceId)).toEqual([ONCE]);
    expect((await recorded())?.pushed).toBe(before);
  });

  test("walked page by page, no page is also scheduled", async () => {
    const t = setupTest();
    for (let n = 0; n <= PUSH_BATCH; n += 1) await switchedPerson(t, `p${n}@example.invalid`, `p${n}`);
    objects(t);
    const first = await walk(t);
    expect(first.next).not.toBeNull();
    expect(await walk(t, first.next)).toMatchObject({ next: null });
    const jobs = await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.filter((job) => job.name.includes("flagObjects:reconcile"))).toEqual([]);
  });

  test("the switch goes when its flags do: every id it names is still a real flag", async () => {
    const real = await vi.importActual<typeof import("@context/shared/src/flags.cjs")>("@context/shared/src/flags.cjs");
    expect([ONCE, TRIP].filter((id) => !real.isFlagId(id))).toEqual([]);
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
