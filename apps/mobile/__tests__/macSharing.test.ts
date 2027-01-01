/** @jest-environment jsdom */
/**
 * Sharing a place in a workspace on a Mac from the ordinary share dialog, and what somebody it is shared with can then
 * do in the same file browser. `support/fakeMac.ts` stands in for the Mac and `cloud` for the workspace's object, whose
 * own rules and attack tests are `apps/mcp/test/macPeople.test.mjs`.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { LocalNotes } from "@context/desktop-bridge";
import { deviceActions } from "../features/console/files/device/deviceActions";
import { deviceFiles } from "../features/console/files/device/deviceFiles";
import { listOf, macSharing, saveList, type MacPerson } from "../features/console/files/device/macSharing";
import { addGrant, grantDetail, tierWrite } from "../features/console/files/shareDialog/grants";
import { audiencePositions } from "../features/console/files/scope";
import { LiveShareDialog } from "../features/console/files/shareDialog/LiveShareDialog";
import { fakeMac, type FakeMac, type Rules } from "./support/fakeMac";

const mockCloud = jest.fn((): never => { throw new Error("the control plane was asked"); });
jest.mock("convex/react", () => ({ useConvex: () => ({}), useQuery: () => mockCloud(), useAction: () => mockCloud(), useMutation: () => mockCloud() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const members = [
  { userId: "u1", role: "owner", name: "Dana", isMe: true },
  { userId: "u2", role: "member", name: "Ana", isMe: false },
];
const groups = [{ groupId: "g1", name: "acme-leads", label: "leads", liveCount: 2 }];
const directory = { members, groups };

type Setting = { kind: string; base: "private" | "team"; people: MacPerson[]; version: number };
let mac: FakeMac;
let settings: Map<string, Setting>;
let sent: Record<string, unknown>[];
/** What the gateway does with an owner's commands: sharing is kept beside the members, everything else is the Mac's. */
let owner: LocalNotes;
beforeEach(() => {
  mac = fakeMac();
  settings = new Map();
  sent = [];
  owner = async (workspace, command) => {
    if (command.op !== "access" && command.op !== "share") return await mac.localNotes(workspace, command);
    sent.push(command);
    if (command.op === "access") {
      const ids = command.ids as string[];
      const at = ids.find((id) => settings.has(id)) ?? null;
      const { base, people } = at === null ? { base: "private" as const, people: [] } : settings.get(at)!;
      return { ok: true, value: { at, base, people, version: settings.get(ids[0]!)?.version ?? 0 } };
    }
    const { id, kind, base, people, expected } = command as unknown as Setting & { id: string; expected: number };
    if ((settings.get(id)?.version ?? 0) !== expected) return { ok: false, status: 409 };
    settings.set(id, { kind, base, people, version: expected + 1 });
    mac.share({ id, open: base === "team" || people.length > 0, team: base === "team", kept: [...settings.keys()].filter((held) => held !== id) });
    return { ok: true, value: { version: expected + 1 } };
  };
});

/** Ana's door: held to the settings that name her or everybody. */
const asAna = (role: 1 | 2 = 1): LocalNotes => async (_workspace, command) => {
  const set: Rules["set"] = {};
  for (const [id, { base, people }] of settings) {
    const hers = people.find((one) => one.kind === "members" || one.id === "u2");
    set[id] = base === "team" ? [role, "team"] : hers === undefined ? [0, "private"] : [hers.role === "edit" ? 2 : 1, `@#${id}`];
  }
  return mac.localNotesFor({ set }, command);
};

async function workspace() {
  const files = deviceFiles("w1", owner);
  await files.writeNote({ path: "plans/a.md", text: "alpha" });
  await files.writeNote({ path: "secret/pay.md", text: "alpha pay" });
  return { files, sharing: macSharing("w1", owner) };
}

test("a folder shared from the dialog opens for them with what is in it, and nothing else shows", async () => {
  const { sharing } = await workspace();
  const list = listOf(await sharing.read("plans"), directory);
  expect(list).toMatchObject({ tier: "private", base: null, from: null, grantees: [] });
  expect(await saveList(sharing, "plans", addGrant(list, { kind: "member", userId: "u2", label: "Ana" }, "view"), list.version, directory)).toBeNull();
  const ana = deviceFiles("w1", asAna(), false);
  expect((await ana.listFiles({ path: "" })).entries.map(({ name, readOnly }) => [name, readOnly])).toEqual([["plans", true]]);
  expect((await ana.readNote({ path: "plans/a.md" })).text).toBe("alpha");
  await expect(ana.readNote({ path: "secret/pay.md" })).rejects.toMatchObject({ data: { code: "FILE_NOT_FOUND" } });
  expect((await ana.searchContext("alpha")).hits.map(({ path }) => path)).toEqual(["plans/a.md"]);
  // The note says it follows its folder.
  expect(listOf(await sharing.read("plans/a.md"), directory)).toMatchObject({ from: "plans", grantees: [{ kind: "user", userId: "u2", label: "Ana", member: true }] });
});

test("what is kept away from the computer is ids: no path and no name of a place", async () => {
  const { sharing } = await workspace();
  await sharing.setTier("plans", "team");
  await sharing.read("secret/pay.md");
  expect(sent.length).toBeGreaterThan(2);
  expect(JSON.stringify(sent)).not.toMatch(/plans|secret|pay|a\.md/);
});

test("a note the owner makes in a shared folder is said to be closed until it is shared", async () => {
  const { files, sharing } = await workspace();
  await sharing.setTier("plans", "team");
  await files.writeNote({ path: "plans/new.md", text: "draft" });
  expect(await sharing.read("plans/a.md")).toMatchObject({ base: "team", from: "plans" });
  expect(await sharing.read("plans/new.md")).toMatchObject({ base: "private", from: null, people: [] });
  const shown = Object.fromEntries((await files.listFiles({ path: "plans" })).entries.map(({ name, visibility }) => [name, visibility]));
  expect(shown).toEqual({ "a.md": "team", "new.md": "private" });
  await sharing.setTier("plans/new.md", "team");
  expect((await deviceFiles("w1", asAna(), false).readNote({ path: "plans/new.md" })).text).toBe("draft");
});

test("the tree's Everyone here keeps the people named on the place, and Only owners closes it to the rest", async () => {
  const { sharing } = await workspace();
  const actions = deviceActions("w1", owner, () => undefined);
  const list = listOf(await sharing.read("plans"), directory);
  await saveList(sharing, "plans", addGrant(list, { kind: "group", group: "acme-leads", label: "leads" }, "edit"), 0, directory);
  await actions.setDirectoryVisibility({ path: "plans", visibility: "team" } as never);
  expect([...settings.values()]).toMatchObject([{ base: "team", people: [{ kind: "group", id: "g1", name: "acme-leads", role: "edit" }] }]);
  await actions.setDirectoryVisibility({ path: "plans", visibility: "private" } as never);
  expect([...settings.values()]).toMatchObject([{ base: "private", people: [{ kind: "group", id: "g1" }] }]);
  expect(tierWrite(listOf(await sharing.read("plans/a.md"), directory), "private")).toEqual({ base: "private", grantees: [] });
});

test("a group stays on the list while the groups have not loaded, and nobody says it is empty", async () => {
  const { sharing } = await workspace();
  await saveList(sharing, "plans", { base: "private", grantees: [{ groupId: "g1", role: "edit" }] }, 0, directory);
  const unloaded = { members, groups: [] };
  const list = listOf(await sharing.read("plans"), unloaded);
  expect(grantDetail(list.grantees[0]!, "@acme")).toBe("Group");
  expect(await saveList(sharing, "plans", addGrant(list, { kind: "member", userId: "u2", label: "Ana" } as never, "view"), 1, unloaded)).toBeNull();
  expect([...settings.values()][0]!.people).toMatchObject([{ kind: "group", id: "g1", name: "acme-leads", role: "edit" }, { kind: "user", id: "u2" }]);
  // One that was never on it can't be put there unknown.
  expect(await saveList(sharing, "plans", { base: "private", grantees: [{ groupId: "g9", role: "edit" }] }, 2, unloaded)).toContain("Only people and groups");
});

test("a stale list and an outsider are refused in words", async () => {
  const { sharing } = await workspace();
  await sharing.setTier("plans", "team");
  const write = { base: "private" as const, grantees: [] };
  expect(await saveList(sharing, "plans", write, 0, directory)).toMatch(/changed somewhere else/);
  expect(await saveList(sharing, "plans", { base: "private", grantees: [{ handle: "@stranger", role: "view" }] }, 1, directory)).toMatch(/in this workspace/);
  expect(settings.size).toBe(1);
  expect(audiencePositions({ offersAllUsers: false, membersWritable: true, scope: "private", linkable: false })).toEqual(["private", "team"]);
});

test("somebody who may edit deletes into the owner's trash, and somebody who may not is told so", async () => {
  const { files, sharing } = await workspace();
  await sharing.setTier("plans", "team");
  await expect(deviceFiles("w1", asAna(1), false).writeNote({ path: "plans/a.md", text: "x", expectedEtag: (await files.readNote({ path: "plans/a.md" })).etag })).rejects.toMatchObject({ data: { code: "STORAGE_FAILED" } });
  const ana = deviceFiles("w1", asAna(2), false);
  expect(await ana.trashEntry({ path: "plans/a.md" })).toMatchObject({ from: "plans/a.md", to: "trash/a.md" });
  await expect(ana.readNote({ path: "trash/a.md" })).rejects.toMatchObject({ data: { code: "FILE_NOT_FOUND" } });
  await expect(ana.restoreTrashEntry({ from: "trash/a.md", to: "plans/a.md" })).rejects.toMatchObject({ data: { message: expect.stringMatching(/Ask them/) } });
  expect((await files.readNote({ path: "trash/a.md" })).text).toBe("alpha");
});

const roots: (() => void)[] = [];
afterEach(() => { while (roots.length > 0) roots.pop()!(); });
const byId = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);

test("the share dialog reads and writes there, asks the control plane nothing, and offers no link", async () => {
  const { sharing } = await workspace();
  await saveList(sharing, "plans", { base: "private", grantees: [{ userId: "u2", role: "view" }] }, 0, directory);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  roots.push(() => { act(() => root.unmount()); container.remove(); });
  const save = jest.fn((path: string, write: never, expected: number, known: never) => saveList(sharing, path, write, expected, known));
  await act(async () => root.render(createElement(LiveShareDialog as never, {
    workspaceId: "w1", path: "plans", entryKind: "folder", mac: { workspace: "w1", read: sharing.read, save }, groups,
    shares: [{ audience: "anyone", entryPath: "plans", shareId: "s1", token: "t" }],
    origin: "https://example.invalid", onShare: mockCloud, onCopyLink: mockCloud, onRevoke: mockCloud, onSetPreviewTitle: mockCloud, onClose: () => undefined,
    onSetScope: mockCloud, context: { slug: "acme", kind: "shared", viewerIsOwner: true },
    access: { visibility: "private", exception: false, members },
  } as never)));
  expect(byId("share-grant-user:u2")?.textContent).toContain("Ana");
  for (const absent of ["share-copy-link", "share-open-link", "share-more", "share-grants-back"]) expect(byId(absent)).toBeNull();
  expect(mockCloud).not.toHaveBeenCalled();
});
