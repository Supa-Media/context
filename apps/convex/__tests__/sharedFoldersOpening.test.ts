/**
 * WHO A COPY, A MOVE OR AN ARCHIVE WOULD NEWLY OPEN SOMETHING TO, asked before it is made (`functions/lib/nodes/opening.ts`,
 * `apps/mcp/src/privacy/opening.js`). Every case is asked of the workspace object. Every value is fake.
 */
import { ask, createGroup } from "./standIn/uncalled.helpers";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { refreshSnapshot } from "../functions/lib/nodes/accessBackfill";
import { bodyOf, CLIENT_A, registerClient, seedConnectedClient, token } from "./controlPlane/fixtures.helpers";
import { gatewayPost } from "./fixtures.helpers";
import { type Person, sharedFolders } from "./sharedFolders.helpers";
import { setList } from "./rowAccess.helpers";

vi.setConfig({ testTimeout: 90_000 });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** What an owner's AI client may do: act as an owner, or only as an editor. */
const connections = { full: ["context:read", "context:write", "context:private"], below: ["context:read", "context:write"] };

type World = Awaited<ReturnType<typeof sharedFolders>>;
type Action = "move" | "copy" | "archive";
type Item = { from: string; to?: string };

type Answer = { readers: Record<string, unknown> | null; refused?: string; seen?: string; before?: string };

/** The answer, which must come from the object. */
async function whole(f: World, who: Person, action: Action, items: Item[], before?: string): Promise<Answer> {
  const ask = async () => {
    const real = globalThis.fetch;
    let object = false;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const sent = new Headers(init?.headers).get("x-tex-call") ?? "";
      object ||= decodeURIComponent(sent).includes("ws.share.opening") || (typeof init?.body === "string" && init.body.includes("ws.share.opening"));
      return await real(input, init);
    });
    try {
      const answer = await f.as(who).action(api.functions.nodesAccessObjects.shareListNow, {
        workspaceId: f.workspaceId,
        path: items[0]!.from,
        opening: { action, items, ...(before === undefined ? {} : { before }) },
      });
      expect({ served: answer.served, list: answer.list }).toEqual({ served: true, list: null });
      return { object, said: answer.opening as Answer };
    } finally {
      vi.stubGlobal("fetch", real);
    }
  };
  const { object, said } = await ask();
  expect(object).toBe(true);
  return said;
}

/** Who it is, as the notice says it. */
async function opening(f: World, who: Person, action: Action, items: Item[]) {
  const { readers, refused } = await whole(f, who, action, items);
  return refused ?? (readers === null ? null : { names: readers.names, others: readers.others, all: readers.all, ...(readers.chat === true ? { chat: true } : {}) });
}

const names = (...who: string[]) => ({ names: who.map((one) => `${one}@example.invalid`), others: 0, all: true });
const some = (...who: string[]) => ({ ...names(...who), all: false });

test("an owner is told who is on the new folder's list and couldn't open it before", async () => {
  const f = await sharedFolders();
  const TABLE: [Action, string, string, ReturnType<typeof names> | null][] = [
    // Private only because of its folder, and one with a list of its own.
    ["move", "held/plain.md", "pair/a.md", names("ann", "ben")],
    ["copy", "held/plain.md", "pair/a.md", names("ann", "ben")],
    ["copy", "pair/for-ann.md", "pair/a.md", names("ben")],
    ["move", "just/plain.md", "pair/a.md", names("ben")],
    ["move", "held/plain.md", "outside/a.md", names("guest")],
    // Open to the whole team, to a folder with somebody outside it.
    ["move", "open/plain.md", "client/a.md", names("guest")],
    // Nobody new.
    ["move", "open/plain.md", "pair/a.md", null],
    ["move", "pair/plain.md", "just/a.md", null],
    ["move", "pair/plain.md", "pair/box/a.md", null],
    ["copy", "pair/plain.md", "pair/a.md", null],
    ["move", "pair/plain.md", "held/a.md", null],
    // It keeps its own list when it is moved.
    ["move", "pair/for-ann.md", "solo/a.md", null],
    // It stays private to owners in the team's folder.
    ["move", "held/plain.md", "open/a.md", null],
    ["copy", "pair/for-ann.md", "open/a.md", null],
  ];
  const seen: typeof TABLE = [];
  for (const [action, from, to] of TABLE) seen.push([action, from, to, (await opening(f, "owner", action, [{ from, to }])) as never]);
  expect(seen).toEqual(TABLE);
});

test("an owner's copy that stays private to owners is marked so, and nothing else is", async () => {
  const f = await sharedFolders();
  const kept = async (who: Person, action: Action, from: string, to: string) => ((await whole(f, who, action, [{ from, to }])) as { kept?: boolean }).kept === true;
  expect(await kept("owner", "copy", "pair/for-ann.md", "open/a.md")).toBe(true);
  expect(await kept("owner", "copy", "held/plain.md", "open/a.md")).toBe(true);
  // A move is as it was, and these copies are open to whoever opens their folder.
  expect(await kept("owner", "move", "held/plain.md", "open/a.md")).toBe(false);
  expect(await kept("owner", "copy", "open/plain.md", "open/a.md")).toBe(false);
  expect(await kept("owner", "copy", "pair/plain.md", "pair/a.md")).toBe(false);
  expect(await kept("ann", "copy", "pair/plain.md", "open/a.md")).toBe(false);
});

test("a folder and several items: whether each of them would open all of it, or some", async () => {
  const f = await sharedFolders({ "held/tray/item.md": "# Tray\n" });
  // A note inside with a list of its own keeps it, so Ben opens some of the folder.
  expect(await opening(f, "owner", "move", [{ from: "held/box", to: "pair/box-2" }])).toEqual(some("ann", "ben"));
  expect(await opening(f, "owner", "move", [{ from: "held/tray", to: "pair/tray" }])).toEqual(names("ann", "ben"));
  // Everything under a copied folder follows the new one, its own list left behind.
  expect(await opening(f, "owner", "copy", [{ from: "pair/bundle", to: "pair/bundle-2" }])).toEqual(names("ben"));
  expect(await opening(f, "owner", "move", [{ from: "pair/bundle", to: "pair/box/bundle" }])).toBeNull();
  expect(await opening(f, "owner", "move", [{ from: "held/plain.md", to: "pair/a.md" }, { from: "just/plain.md", to: "pair/b.md" }])).toEqual(names("ann", "ben"));
  expect(await opening(f, "owner", "move", [{ from: "held/plain.md", to: "pair/a.md" }, { from: "held/tray", to: "solo/tray" }])).toEqual(some("ann", "ben"));
});

test("three names, then how many more, and a group by its name", async () => {
  const f = await sharedFolders();
  await f.share("client", "private", ["ann", "ben", "cal", "guest"]);
  const made = await ask(f.as("owner"), createGroup, { workspaceId: f.workspaceId, label: "Band" });
  const groupId = (made as { groupId: string }).groupId;
  await f.t.run(async (ctx) => {
    for (const who of ["ann", "ben"] as const) await ctx.db.insert("workspaceGroupMembers", { workspaceId: f.workspaceId, groupId: groupId as Id<"workspaceGroups">, userId: f.people[who], addedBy: f.people.owner, addedAt: 0 });
  });
  await setList(f.t, { workspaceId: f.workspaceId, path: "solo", base: "private", grantees: [{ groupId, role: "edit" }, { userId: f.people.cal, role: "edit" }] as never });
  await f.settle();
  expect(await opening(f, "owner", "move", [{ from: "held/plain.md", to: "client/a.md" }])).toEqual({ ...names("ann", "ben", "cal"), others: 1 });
  expect(await opening(f, "owner", "move", [{ from: "held/plain.md", to: "solo/a.md" }])).toMatchObject({ names: [expect.stringMatching(/band/i), "cal@example.invalid"], others: 0 });
  // Ann could open it already, so only Ben is new, and the group isn't.
  expect(await opening(f, "owner", "copy", [{ from: "just/plain.md", to: "solo/a.md" }])).toEqual(names("ben", "cal"));
});

test("an archive, to where it would go", async () => {
  const f = await sharedFolders({ "4-archive/old.md": "# Old\n" });
  await f.share("4-archive", "private", ["ann"]);
  await f.settle();
  expect(await opening(f, "owner", "archive", [{ from: "held/plain.md" }])).toEqual(names("ann"));
  expect(await opening(f, "owner", "archive", [{ from: "open/plain.md" }])).toBeNull();
  await f.share("4-archive", "team");
  await f.settle();
  expect(await opening(f, "owner", "archive", [{ from: "held/plain.md" }])).toBeNull();
});

test("the folder it leaves is said only where that isn't open to the whole team, and never for a copy", async () => {
  const f = await sharedFolders();
  const leaves = async (who: Person, action: Action, items: Item[]) => (await whole(f, who, action, items)).readers?.leaves;
  expect(await leaves("owner", "move", [{ from: "held/plain.md", to: "pair/a.md" }])).toEqual({ folder: "held" });
  expect(await leaves("owner", "move", [{ from: "held/plain.md", to: "pair/a.md" }, { from: "just/plain.md", to: "pair/b.md" }])).toEqual({ folder: null });
  expect(await leaves("owner", "move", [{ from: "open/plain.md", to: "client/a.md" }])).toBeNull();
  expect(await leaves("owner", "copy", [{ from: "held/plain.md", to: "pair/a.md" }])).toBeNull();
  expect(await leaves("ann", "move", [{ from: "just/plain.md", to: "pair/a.md" }])).toEqual({ folder: "just" });
});

test("a folder the mover can't open is not named as the one it leaves", async () => {
  const f = await sharedFolders({ "held/shown/plain.md": "# Shown\n" });
  // Ann holds this folder's list, and not that of the one it stands in.
  await f.share("held/shown", "private", ["ann"]);
  await f.share("held/shown/plain.md", "team");
  await f.settle();
  // Its own setting goes with it, so ask of a folder and a note together to have somebody new.
  const answer = await whole(f, "ann", "move", [{ from: "held/shown", to: "pair/shown" }, { from: "just/plain.md", to: "pair/b.md" }]);
  expect(answer.readers).toMatchObject({ names: null, leaves: null });
  expect(JSON.stringify(answer)).not.toContain("held");
});

test("a list changed while the notice is read is another answer, and an Undo to the same people is nobody new", async () => {
  const f = await sharedFolders();
  const item = { from: "just/plain.md", to: "pair/a.md" };
  const first = await whole(f, "owner", "move", [item]);
  expect(await whole(f, "owner", "move", [item])).toEqual(first);
  await f.share("pair", "private", ["ann", "ben", "cal"]);
  await f.settle();
  const second = await whole(f, "owner", "move", [item]);
  expect(second.seen).not.toBe(first.seen);
  expect(second.before).toBe(first.before);
  // Moved to where only Ann and Ben are, then back to Ann's: nobody new either way of asking.
  const away = await whole(f, "owner", "move", [{ from: "just/plain.md", to: "solo/a.md" }]);
  await f.moved("just/plain.md", "solo/a.md");
  const back = [{ from: "solo/a.md", to: "just/plain.md" }];
  expect((await whole(f, "owner", "move", back)).readers).toMatchObject({ names: ["ann@example.invalid"] });
  expect((await whole(f, "owner", "move", back, away.before)).readers).toBeNull();
  // Somebody was added to it since, who couldn't open it before.
  await f.share("just", "private", ["ann", "cal"]);
  await f.settle();
  expect((await whole(f, "owner", "move", back, away.before)).readers).toMatchObject({ names: ["ann@example.invalid", "cal@example.invalid"] });
});

describe("a group chat's folder", () => {
  const CHAT = "tex/groups/0123456789ab";
  const chat = async () => {
    const f = await sharedFolders({ [`${CHAT}/plan.md`]: "# Plan\n" });
    await f.t.run(async (ctx) => {
      const row = (await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", f.workspaceId).eq("path", CHAT)).first())!;
      for (const granteeUserId of [f.people.ann, f.people.ben]) {
        await ctx.db.insert("nodeAccess", { workspaceId: f.workspaceId, nodeId: row._id, granteeKind: "user", granteeUserId, role: "edit", grantedBy: f.people.owner, at: 1, source: "owner" });
      }
      await refreshSnapshot(ctx as MutationCtx, f.workspaceId);
    });
    await f.settle();
    return f;
  };

  test("a copy into it is told as everyone in the chat, with no name", async () => {
    const f = await chat();
    expect(await opening(f, "ann", "copy", [{ from: "just/plain.md", to: `${CHAT}/a.md` }])).toEqual({ names: null, others: 0, all: true, chat: true });
  });

  test("a copy or a move out of it is refused before anybody is asked", async () => {
    const f = await chat();
    expect(await opening(f, "ann", "copy", [{ from: `${CHAT}/plan.md`, to: "pair/a.md" }])).toBe("You can't copy this here, because some people here aren't in its group chat.");
    expect(await opening(f, "ann", "move", [{ from: `${CHAT}/plan.md`, to: "pair/a.md" }])).toBe("You can't move this here, because some people here aren't in its group chat.");
    // Somebody who isn't in the chat hears nothing of it.
    expect(await opening(f, "cal", "move", [{ from: `${CHAT}/plan.md`, to: "open/a.md" }])).toBeNull();
    expect(await opening(f, "owner", "move", [{ from: `${CHAT}/plan.md`, to: "open/a.md" }])).toBeNull();
  });
});

describe("an editor", () => {
  const hidden = { chat: false, names: null, others: 0, all: true };
  test("is told there is somebody new, and is sent neither a name nor a number, nor a mark that stands for them", async () => {
    const f = await sharedFolders();
    expect(await whole(f, "ann", "move", [{ from: "open/plain.md", to: "client/a.md" }])).toEqual({ readers: { ...hidden, leaves: null } });
    expect(await whole(f, "ann", "move", [{ from: "just/plain.md", to: "pair/a.md" }])).toEqual({ readers: { ...hidden, leaves: { folder: "just" } } });
    expect(await whole(f, "ann", "copy", [{ from: "pair/for-ann.md", to: "pair/a.md" }])).toEqual({ readers: { ...hidden, leaves: null } });
  });

  test("is told why, and not asked, where it will be refused", async () => {
    const f = await sharedFolders({ "viewed/plain.md": "# Viewed\n", "4-archive/old.md": "# Old\n" });
    await f.share("viewed", "private", [], ["ann"]);
    await f.share("4-archive", "team");
    await f.settle();
    expect(await opening(f, "ann", "move", [{ from: "pair/plain.md", to: "open/a.md" }])).toBe("You can't move this here, because some people here can't open it.");
    expect(await opening(f, "ann", "copy", [{ from: "pair/plain.md", to: "open/a.md" }])).toBe("You can't copy this here, because some people here can't open the original.");
    expect(await opening(f, "ann", "archive", [{ from: "pair/plain.md" }])).toBe("You can't archive this, because some people in the Archive can't open it. Ask an owner to archive it.");
    expect(await opening(f, "ann", "move", [{ from: "viewed/plain.md", to: "pair/a.md" }])).toBe("You can't move this, because you can only view the folder it's in.");
    // One of several is enough.
    expect(await opening(f, "ann", "move", [{ from: "just/plain.md", to: "pair/a.md" }, { from: "viewed/plain.md", to: "pair/b.md" }])).toBe("You can't move this, because you can only view the folder it's in.");
    await f.share("4-archive", "private", ["ann", "ben"]);
    await f.settle();
    expect(await opening(f, "ann", "archive", [{ from: "viewed/plain.md" }])).toBe("You can't archive this, because you can only view the folder it's in.");
    // A copy leaves it where it is, and one that opens to nobody new is made.
    expect(await opening(f, "ann", "copy", [{ from: "viewed/plain.md", to: "pair/a.md" }])).toEqual({ names: null, others: 0, all: true });
    expect(await opening(f, "ann", "move", [{ from: "viewed/plain.md", to: "just/a.md" }])).toBeNull();
  });

  test("is told nothing of a folder they can't open", async () => {
    const f = await sharedFolders();
    // The same whether that folder has a list, is private to owners, or isn't there.
    for (const to of ["client/a.md", "held/a.md", "nowhere/a.md"]) expect(await whole(f, "ben", "move", [{ from: "pair/plain.md", to }])).toEqual({ readers: null });
  });

  test("hears the same of a folder with and without something hidden in it", async () => {
    const f = await sharedFolders({ "pair/twin/plain.md": "# Bundle\n" });
    // Ben can't open one of the notes in the bundle.
    const [withHidden, without] = [await whole(f, "ben", "copy", [{ from: "pair/bundle", to: "client/x" }]), await whole(f, "ben", "copy", [{ from: "pair/twin", to: "client/x" }])];
    expect(withHidden).toEqual(without);
    await f.share("client", "private", ["ann", "ben", "guest"]);
    await f.settle();
    const [moved, twin] = [await whole(f, "ben", "move", [{ from: "pair/bundle", to: "client/x" }]), await whole(f, "ben", "move", [{ from: "pair/twin", to: "client/x" }])];
    expect(twin.readers).not.toBeNull();
    expect(moved).toEqual(twin);
  });
});

test("a plain member, who moves nothing, is asked nothing", async () => {
  const f = await sharedFolders();
  await f.t.run(async (ctx) => {
    const row = (await ctx.db.query("workspaceMembers").collect()).find((one) => one.userId === f.people.ann)!;
    await ctx.db.patch(row._id, { role: "member" });
  });
  expect(await whole(f, "ann", "move", [{ from: "just/plain.md", to: "pair/a.md" }])).toEqual({ readers: null });
});

test("an AI client's question is answered with the people and any refusal, and none of the app's marks", async () => {
  const f = await sharedFolders();
  await registerClient(f.t, CLIENT_A);
  for (const who of ["owner", "ann"] as const) await seedConnectedClient(f.t, { workspaceId: f.workspaceId, userId: f.people[who], clientId: CLIENT_A, accessToken: token(`opening_${who}`), scopes: connections.full });
  const ask = async (who: "owner" | "ann", body: Record<string, unknown>) =>
    await bodyOf(await gatewayPost(f.t, "/gateway/privacy", { accessToken: token(`opening_${who}`), expectedWorkspaceId: f.workspaceId, op: "opening", ...body }));
  const items = [{ from: "just/plain.md", to: "pair/a.md" }];
  const readers = { chat: false, names: ["ben@example.invalid"], others: 0, all: true, leaves: { folder: "just" } };
  expect(await ask("owner", { action: "move", items })).toEqual({ ok: true, opening: { readers } });
  expect(await ask("ann", { action: "move", items })).toEqual({ ok: true, opening: { readers: { ...readers, names: null } } });
  expect(await ask("ann", { action: "move", items: [{ from: "pair/plain.md", to: "open/a.md" }] })).toEqual({
    ok: true,
    opening: { readers: null, refused: "You can't move this here, because some people here can't open it." },
  });
  // Agents make no copies.
  expect(await ask("owner", { action: "copy", items })).not.toHaveProperty("opening");
});

test("an AI client is told nobody could say, never that nobody is new, when the object does not answer", async () => {
  const f = await sharedFolders();
  await registerClient(f.t, CLIENT_A);
  await seedConnectedClient(f.t, { workspaceId: f.workspaceId, userId: f.people.owner, clientId: CLIENT_A, accessToken: token("opening_owner"), scopes: connections.full });
  f.fail(["ws.share.opening"]);
  const answer = await gatewayPost(f.t, "/gateway/privacy", { accessToken: token("opening_owner"), expectedWorkspaceId: f.workspaceId, op: "opening", action: "move", items: [{ from: "just/plain.md", to: "pair/a.md" }] });
  // The gateway makes no move it could not ask about (`apps/mcp/src/tools/session.js`), and only an error tells it so.
  expect(answer.status).toBe(503);
  expect(await bodyOf(answer)).not.toHaveProperty("opening");
});

test("an owner's AI client that may not act as an owner is answered as an editor: no name, no number, and any refusal", async () => {
  const f = await sharedFolders();
  await f.share("pair", "private", ["owner", "ann", "ben"]);
  await f.share("client", "private", ["owner", "ann", "guest"]);
  await f.settle();
  await registerClient(f.t, CLIENT_A);
  for (const [name, scopes] of Object.entries(connections)) await seedConnectedClient(f.t, { workspaceId: f.workspaceId, userId: f.people.owner, clientId: CLIENT_A, accessToken: token(`opening_${name}`), scopes });
  const ask = async (name: string, from: string, to: string) =>
    (await bodyOf(await gatewayPost(f.t, "/gateway/privacy", { accessToken: token(`opening_${name}`), expectedWorkspaceId: f.workspaceId, op: "opening", action: "move", items: [{ from, to }] }))) as { opening: unknown };
  const nameless = { chat: false, names: null, others: 0, all: true };
  expect((await ask("full", "open/plain.md", "client/a.md")).opening).toMatchObject({ readers: { names: ["guest@example.invalid"] } });
  expect((await ask("below", "open/plain.md", "client/a.md")).opening).toEqual({ readers: { ...nameless, leaves: null } });
  expect((await ask("below", "pair/bundle", "client/bundle")).opening).toEqual({ readers: { ...nameless, leaves: { folder: "pair" } } });
  // Private to owners once there, so this connection would lose it: refused, as its move is.
  expect((await ask("below", "pair/plain.md", "open/a.md")).opening).toEqual({ readers: null, refused: "You can't move this here, because some people here can't open it." });
  // A folder it can't open is never spoken of.
  expect((await ask("below", "pair/plain.md", "held/a.md")).opening).toEqual({ readers: null });
});

test("a question that can't be answered is no answer, not an error", async () => {
  const f = await sharedFolders();
  const ask = (items: Item[]) => f.as("owner").action(api.functions.nodesAccessObjects.shareListNow, { workspaceId: f.workspaceId, path: "held/plain.md", opening: { action: "move", items } });
  expect(await ask([])).toEqual({ served: true, list: null });
  expect(await ask([{ from: "held/plain.md" } as Item])).toEqual({ served: true, list: null });
  // Nor can one whose object does not answer: the app then warns that it can't tell.
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const sent = `${new Headers(init?.headers).get("x-tex-call") ?? ""} ${typeof init?.body === "string" ? init.body : ""}`;
    return sent.includes("ws.share.opening") ? new Response("{}", { status: 503 }) : await real(input, init);
  });
  expect(await ask([{ from: "held/plain.md", to: "pair/plain.md" }])).toEqual({ served: true, list: null });
});

test("asking changes nothing", async () => {
  const f = await sharedFolders();
  const before = [await f.openers("held/plain.md"), await f.filesUnder("held"), await f.filesUnder("pair")];
  await opening(f, "owner", "move", [{ from: "held/plain.md", to: "pair/a.md" }]);
  await opening(f, "owner", "copy", [{ from: "held/plain.md", to: "pair/a.md" }]);
  expect([await f.openers("held/plain.md"), await f.filesUnder("held"), await f.filesUnder("pair")]).toEqual(before);
});
