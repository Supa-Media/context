/**
 * `placesForGrant` with `withoutNames` (`lib/controlPlane/liveGrants.ts` `ContextsOptions`): note mail compares a
 * row's id and its marks and never its `grantedNames`, so its reach checks skip reading them. Each name read walks
 * the person's groups, name identifiers and the workspace's row access, and the pin's are read for every client.
 *
 * The claims, for every kind of grant `placesForGrant` builds rows for (an AI client's personal grant with a joined
 * shared workspace and the pin, a person who holds names by a group, a name identifier and a row grant, a pin reader,
 * a Context background client, a Texts group grant with and without a chat home in the pin, and a home-only grant):
 * the same rows in the same order with every field the same, less `grantedNames`; and no name is read at all.
 *
 * Sabotage (run by hand 2026-12-02, each fails a test here):
 *  - drop `options.withoutNames !== true &&` from `memberPlace`: "reads no names" fails;
 *  - drop the `withoutNames` early returns in `groupSetupRow`: "reads no names" (pin names read) and the group rows fail;
 *  - drop `options.withoutNames === true` in `pinPlace`: "reads no names" fails and the pin's row carries names.
 */

import { afterEach, expect, test, vi } from "vitest";
import { api } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { hashToken } from "../../functions/lib/crypto";
import { placesForGrant, resolveLiveGrant, type LiveGrant } from "../../functions/lib/controlPlane/liveGrants";
import * as grantedNames from "../../functions/lib/grantedNames";
import * as pinnedReaders from "../../functions/lib/pinnedReaders";
import { setAccessRow } from "../standIn/setAccessRow.helpers";
import { addMember, asUser, createUser, createWorkspace } from "../fixtures.helpers";
import { registerClient, seedConnectedClient, token } from "./fixtures.helpers";
import { GUIDE, MEL_TOKEN, TESS_TOKEN, migrate, pinnedWorld, type PinnedWorld } from "../pinnedReaders.helpers";

vi.mock("../../functions/lib/grantedNames", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../functions/lib/grantedNames")>();
  return { ...real, grantedNamesFor: vi.fn(real.grantedNamesFor) };
});
vi.mock("../../functions/lib/pinnedReaders", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../functions/lib/pinnedReaders")>();
  return { ...real, pinReaderNames: vi.fn(real.pinReaderNames) };
});

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "3C1E2C3D-A5B7-4E9F-8C1D-2A3B4C5D6E7F";
const ADA = "+15555550100";
const BO = "+15555550111";
const BG_TOKEN = token("names_background");
const BG_CLIENT = "context_names_background";

type T = PinnedWorld["t"];
type Row = { grantedNames?: string[] };

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` }, body: JSON.stringify(body) });
  return JSON.parse(await response.text()) as Record<string, unknown>;
}

async function texter(t: T, name: string, phone: string) {
  const userId = await createUser(t, `${name}@example.invalid`);
  const personal = await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  expect((await agentPost(t, "/agent-texts/link", { phone, code })).status).toBe("linked");
  return { userId, personal };
}

const counted = () =>
  vi.mocked(grantedNames.grantedNamesFor).mock.calls.length +
  vi.mocked(pinnedReaders.pinReaderNames).mock.calls.length;

// `withoutNames` also drops rule A's `people` (each person's `grantedNames`), which home-only rows carry now that
// Rule A (`tex.group-rule-a`) is on by default (SUPA-209).
type RoomRow = Row & { people?: unknown };
const stripped = (rows: RoomRow[]) => rows.map(({ grantedNames: _names, people: _people, ...rest }) => rest);

/**
 * Mel holds names every way there is: a member of the pin and of a shared workspace, in a group in each, named on a
 * row of the pin, with a handle. Tess reaches the pin as a reader. Ada and Bo text Tex in a group chat that shares a
 * workspace, which gives a home-only grant and a chat home in the pin.
 */
async function world() {
  const w = await pinnedWorld();
  await migrate(w);
  const ember = await createWorkspace(w.t, w.staff, "ember-co", { kind: "shared" });
  await addMember(w.t, ember, w.mel, "editor", w.staff);
  await w.t.run(async (ctx) => {
    for (const [workspaceId, name] of [[w.pinned, "pin-leads"], [ember, "ember-leads"]] as const) {
      const groupId = await ctx.db.insert("workspaceGroups", { workspaceId, name, createdBy: w.staff, createdAt: 1 });
      await ctx.db.insert("workspaceGroupMembers", { groupId, workspaceId, userId: w.mel, addedBy: w.staff, addedAt: 1 });
    }
    const result = await setAccessRow(ctx as unknown as MutationCtx, {
      workspaceId: w.pinned,
      path: GUIDE,
      base: "team",
      grantees: [{ kind: "user", userId: w.mel, role: "view" }],
      actor: { userId: w.staff, role: "owner" },
    });
    expect(result.ok).toBe(true);
  });
  const melOwn = await w.t.run(async (ctx) => (await ctx.db.query("workspaces").withIndex("by_slug", (q) => q.eq("slug", "mel")).unique())!._id);
  await registerClient(w.t, BG_CLIENT);
  // A background client of the pin reader: it holds no names of its own, but the pin reader's names are read for every client.
  const tessOwn = await w.t.run(async (ctx) => (await ctx.db.query("workspaces").withIndex("by_slug", (q) => q.eq("slug", "tess")).unique())!._id);
  await seedConnectedClient(w.t, { workspaceId: tessOwn, userId: w.tess, clientId: BG_CLIENT, accessToken: BG_TOKEN });

  const ada = await texter(w.t, "ada", ADA);
  const bo = await texter(w.t, "bo", BO);
  const alpha = await createWorkspace(w.t, bo.userId, "alpha-co", { kind: "shared" });
  await addMember(w.t, alpha, ada.userId, "editor");
  const answer = await agentPost(w.t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender: ADA, participants: [ADA, BO, LINE], mint: true });
  expect(answer).toMatchObject({ status: "ready", minted: true });
  return { ...w, ember, melOwn, ada, bo, alpha, homeOnlyToken: answer.accessToken as string };
}

/** Every grant to compare: real tokens resolved live, and a Texts group grant on a shared workspace, with and without a home. */
/** Every workspace a grant reaches: its own, then the rest as they were made. */
const everyPlace = async (ctx: QueryCtx, live: LiveGrant, options: { withoutNames?: true } = {}) =>
  await placesForGrant(ctx, live, [String(live.grant.workspaceId), ...(await ctx.db.query("workspaces").collect()).map((row) => String(row._id))], options);

async function grants(w: Awaited<ReturnType<typeof world>>): Promise<Array<[string, (ctx: QueryCtx) => Promise<LiveGrant>]>> {
  const byToken = (accessToken: string) => async (ctx: QueryCtx) => (await resolveLiveGrant(ctx, await hashToken(accessToken)))!;
  const chat = await w.t.run(async (ctx) => (await ctx.db.query("textGroups").collect())[0]!);
  const homeless = await w.t.run(async (ctx) => await ctx.db.insert("textGroups", { groupKey: "names-test-homeless", lastSeenAt: 1 }));
  const groupGrant = (groupId: Id<"textGroups">) => async (ctx: QueryCtx) => {
    const grant = await ctx.db.query("oauthGrants").first();
    const workspace = (await ctx.db.get(w.alpha))!;
    return {
      grant: { ...grant!, userId: w.ada.userId, workspaceId: w.alpha, clientId: "context_texts_group", texGroup: { groupId, coViewerIds: [w.bo.userId], meterWorkspaceId: w.ada.personal } },
      workspace,
      role: "editor",
    } as LiveGrant;
  };
  return [
    ["an AI client of a person who holds names", byToken(MEL_TOKEN)],
    ["a pin reader", byToken(TESS_TOKEN)],
    ["a Context background client", byToken(BG_TOKEN)],
    ["a home-only group grant", byToken(w.homeOnlyToken)],
    ["a Texts group grant, its chat's home in the pin", groupGrant(chat._id)],
    ["a Texts group grant, no home", groupGrant(homeless)],
  ];
}

test("the same rows in the same order, less grantedNames, and each on its own, for every kind of grant", async () => {
  const w = await world();
  let namedRows = 0;
  let outside = 0;
  for (const [who, liveOf] of await grants(w)) {
    const { full, bare } = await w.t.run(async (ctx) => {
      const live = await liveOf(ctx);
      return { full: await everyPlace(ctx, live), bare: await everyPlace(ctx, live, { withoutNames: true }) };
    });
    expect(full.length, who).toBeGreaterThan(0);
    expect(bare, who).toEqual(stripped(full));
    for (const row of bare) expect(Object.keys(row), who).not.toContain("grantedNames");
    // Asked for on its own, each place is the row the whole list holds, with names and without; one it doesn't hold is none.
    for (const [at, row] of full.entries()) {
      const alone = await w.t.run(async (ctx) => {
        const live = await liveOf(ctx);
        return [await placesForGrant(ctx, live, [row.workspaceId]), await placesForGrant(ctx, live, [row.workspaceId], { withoutNames: true })];
      });
      expect(alone, `${who} ${row.slug}`).toEqual([[row], [bare[at]]]);
    }
    const reached = new Set(full.map((row) => String(row.workspaceId)));
    const elsewhere = await w.t.run(async (ctx) => {
      const live = await liveOf(ctx);
      const others = (await ctx.db.query("workspaces").collect()).map((row) => String(row._id)).filter((id) => !reached.has(id));
      return { others, rows: await placesForGrant(ctx, live, [...others, "not-an-id", String(live.grant._id)]) };
    });
    expect(elsewhere.rows, who).toEqual([]);
    outside += elsewhere.others.length;
    namedRows += full.filter((row) => (row.grantedNames?.length ?? 0) > 0).length;
  }
  // The rows this proves anything about carry names without the option: Mel's in her workspaces, the pin reader's, the chat's.
  expect(namedRows).toBeGreaterThanOrEqual(5);
  expect(outside).toBeGreaterThan(0);
  const mel = await w.t.run(async (ctx) => await everyPlace(ctx, (await resolveLiveGrant(ctx, await hashToken(MEL_TOKEN)))!));
  expect(mel.map((row) => row.workspaceId)).toEqual([w.melOwn, w.pinned, w.ember]);
  expect(mel.find((row) => row.workspaceId === w.pinned)?.grantedNames).toEqual(expect.arrayContaining(["pin-leads"]));
  expect(mel.find((row) => row.workspaceId === w.ember)?.grantedNames).toEqual(expect.arrayContaining(["ember-leads"]));
});

test("reads no names with the option, and the same names as before without it", async () => {
  const w = await world();
  for (const [who, liveOf] of await grants(w)) {
    const live = await w.t.run(async (ctx) => await liveOf(ctx));
    vi.mocked(grantedNames.grantedNamesFor).mockClear();
    vi.mocked(pinnedReaders.pinReaderNames).mockClear();
    await w.t.run(async (ctx) => void (await everyPlace(ctx, live, { withoutNames: true })));
    expect(counted(), who).toBe(0);
    await w.t.run(async (ctx) => void (await everyPlace(ctx, live)));
    const expected: Record<string, number> = {
      // Mel's own, the pin and ember-co each read once; the pin is a membership, so no pin reader names.
      "an AI client of a person who holds names": 3,
      // Tess's own, then the pin as a reader.
      "a pin reader": 2,
      // A background client holds no names of its own; the pin's reader names are read for every client.
      "a Context background client": 1,
      // The home row's names are constants, read from nothing; with rule A on by default (SUPA-209) each shared row
      // reads the names of the chat's two people, ada and bo.
      "a home-only group grant": 2,
      // A group chat's client holds no names on its own row, and its home's are constants; with no home, the tagger's
      // reader name is read.
      "a Texts group grant, its chat's home in the pin": 0,
      "a Texts group grant, no home": 1,
    };
    expect(counted(), who).toBe(expected[who]);
  }
});
