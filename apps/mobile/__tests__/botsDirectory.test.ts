/**
 * @jest-environment jsdom
 */
import { act } from "react";
import { afterEach, expect, jest, test } from "@jest/globals";
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Grok Bot's webhook is saved, so Context can reach it; Socials has none (`botHookList`, read by every member).
const HOOKS = [{ bot: "grok-bot", host: "bot.example.com", headerEnds: null, setByName: "nora", lastCallAt: null, lastCallOk: null, lastCallStatus: null, canReplace: true }];
jest.mock("convex/react", () => ({
  useQuery: (ref: unknown) => ((jest.requireActual("convex/server") as { getFunctionName: (ref: unknown) => string }).getFunctionName(ref).endsWith("botHookList") ? HOOKS : []),
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
// The app's note read (`useReadNote`) goes to the gateway: here it is answered by this test's own `useAction`, under the
// name `files.readNote`.
jest.mock("../features/console/files/useReadNote", () => ({
  useReadNote: () =>
    (jest.requireMock("convex/react") as { useAction: (ref: unknown) => unknown }).useAction(
      (require("@context/convex/_generated/api") as { api: { functions: { files: { readNote: unknown } } } }).api.functions.files.readNote,
    ),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No fixture gateway session");
  },
}));

let mockQuery: Record<string, string> = {};
jest.mock("expo-router", () => ({ useGlobalSearchParams: () => mockQuery }));
import { CARD, fakeIO, status } from "./botRunner/fixtures";
import type { NotePage, NoteQueryInput, NoteRow } from "@context/sdk";
import { all, entry, host, mount, one, press, strip, type as typeText, key, unmountAll, windowOf } from "./projectPage/fixtures";
import type { FolderListing } from "../features/console/files/types";
import { addBotAnswered, addBotAsked, askToAddBot } from "../features/console/files/folderPage/bots/addBotMemory";
import { refreshAll } from "../features/console/files/folderPage/bots/RefreshAll";
import { botsOf } from "../features/console/files/folderPage/bots/bots";
import type { ListNote } from "../features/console/files/listBlock/model";
import { directoryRows } from "../features/console/files/folderPage/bots/botDirectory";

const card = (folder: string, holder: string, owner: string): NoteRow => ({
  path: folder + "/about.md", noteId: "note-" + folder,
  properties: { kind: "agent", bot: "muse", holder, belongs_to: owner, mail_name: folder.split("/").pop()! },
});
const direct = card("bots/scout", "Scout", "@nora");
const mine = card("bots/nora/forge", "Forge", "@nora");
const foreign = card("bots/nora/other", "Other", "@tess");
const theirs = card("bots/tess/builder", "Builder", "@tess");
const plain: NoteRow = { noteId: "directory", path: "bots/nora/about.md", properties: { title: "Nora" } };
const notes = [plain, direct, mine, foreign, theirs, card("areas/bots/legacy", "Legacy", "@nora")];
const listing = (path: string, children: string[] = []): FolderListing => ({
  path, entries: children.map((name) => entry("folder", path + "/" + name)), folderDefault: "team", truncated: false, manifestUsable: true,
});
const root = listing("bots", ["nora", "tess", "scout"]);
const owner = listing("bots/nora", ["forge", "other"]);

function setup() {
  const files: string[] = [];
  const reads: string[] = [];
  const folders: string[] = [];
  const page = host([], { files, notes, reads });
  const queryNotes = jest.fn(async ({ folder, cursor }: NoteQueryInput): Promise<NotePage> => {
    const rows = folder === "bots" ? (cursor ? [direct] : [plain]) : folder === "bots/nora" ? [mine, foreign] : folder === "bots/tess" ? [theirs] : [];
    return { kind: "noteQuery", rows, nextCursor: folder === "bots" && !cursor ? "1." + "a".repeat(64) : null };
  });
  const load = jest.fn(page.source.load);
  const live = {
    ...page, botsByOwner: true, botOwnerHandle: "nora",
    source: { ...page.source, load, loadFront: async () => [], queryNotes },
    tasks: { ...page.tasks!, io: { ...page.tasks!.io, makeFolder: async (path: string) => { folders.push(path); } } },
  };
  return { live, folders, files, reads, queryNotes, load };
}

afterEach(() => { mockQuery = {}; unmountAll(); addBotAnswered(); });

test("the root pages the SDK, distinguishes plain folders from direct bots and makes no detail reads", async () => {
  windowOf(1440);
  const { live, queryNotes, load, reads } = setup();
  const { container, selected } = await mount(live, root);
  const visible = strip(container.textContent);
  expect(visible).not.toMatch(/Forge|Builder|Other|Legacy|Refresh|Add a bot|assistant|environment/i);
  expect(visible).toMatch(/Nora/);
  expect(visible).toMatch(/Tess/);
  expect(visible.match(/Scout/g)).toHaveLength(1);
  expect(queryNotes.mock.calls.map(([input]) => input.folder)).toEqual(["bots", "bots"]);
  expect(load).not.toHaveBeenCalled();
  expect(reads).toEqual([]);
  await press(one("bots-folder-bots/tess"));
  expect(selected).toEqual(["bots/tess"]);
});

test.each([true, false])("Create bot takes the viewer to their own folder, existing=%s", async (exists) => {
  windowOf(390);
  const { live, folders, files, queryNotes } = setup();
  if (!exists) queryNotes.mockResolvedValueOnce({ kind: "noteQuery", rows: [direct], nextCursor: null });
  const { selected } = await mount(live, exists ? root : listing("bots", ["tess", "scout"]));
  expect(folders).toEqual([]);
  await press(one("bots-create"));
  expect(folders).toEqual(exists ? [] : ["bots/nora"]);
  expect(selected).toEqual(["bots/nora"]);
  expect(files).toEqual([]);
  expect(addBotAsked(live.workspaceId, "bots/nora")).toBe(true);
  unmountAll();
  await mount(live, owner);
  expect(addBotAsked(live.workspaceId, "bots/nora")).toBe(false);
  expect(all("bots-add")).toHaveLength(0);
});

test("another owner's folder shows just their cards without my tools", async () => {
  windowOf(390);
  const { live, load, reads } = setup();
  const { container } = await mount(live, listing("bots/tess", ["builder"]));
  const visible = strip(container.textContent);
  expect(visible).toContain("Builder");
  expect(visible).not.toMatch(/Forge|Legacy|Refresh|Add a bot|assistant|environment/i);
  expect(load).not.toHaveBeenCalled();
  expect(reads).toEqual([]);
});

test("Refresh my bots excludes direct bots and differently owned cards in my folder", async () => {
  windowOf(1440);
  const { live, files } = setup();
  const { container } = await mount(live, owner);
  expect(files).toEqual([]);
  expect(strip(container.textContent)).toContain("Refresh my bots");
  await press(one("bots-refresh-all"));
  expect(files.map(file => file.split("\n")[0])).toEqual(["create bots/nora/forge/mail/nora.md"]);
});

test("a same-path replacement after the list loaded never receives a refresh", async () => {
  const { live, files, queryNotes } = setup();
  await mount(live, owner);
  queryNotes.mockImplementation(async ({ folder }) => ({ kind: "noteQuery", rows: folder === "bots/nora" ? [{ ...mine, noteId: "replacement" }] : [], nextCursor: null }));
  await press(one("bots-refresh-all"));
  expect(files).toEqual([]);
});

test("an unavailable SDK gives a retry without falling back to workspace cards", async () => {
  const { live, queryNotes } = setup();
  queryNotes.mockRejectedValueOnce(new Error("refused"));
  const { container } = await mount(live, listing("bots", ["tess"]));
  expect(strip(container.textContent)).not.toMatch(/Scout|Forge|Builder|Legacy/);
  expect(all("bots-create")).toHaveLength(0);
  await press(one("bots-retry"));
  expect(strip(container.textContent)).toContain("Scout");
});

test("with no connection the page draws the cards this device kept, not a failure", async () => {
  const { live, queryNotes } = setup();
  queryNotes.mockRejectedValue(new Error("offline"));
  const { container } = await mount({ ...live, source: { ...live.source, isOffline: () => true } }, root);
  expect(strip(container.textContent)).toContain("Legacy");
  expect(all("bots-retry")).toHaveLength(0);
});

test("a failed create from Agent Mail stays at the root", async () => {
  const { live, queryNotes } = setup();
  askToAddBot(live.workspaceId);
  queryNotes.mockResolvedValueOnce({ kind: "noteQuery", rows: [], nextCursor: null });
  live.tasks.io.makeFolder = async () => { throw new Error("refused"); };
  const { selected } = await mount(live, listing("bots"));
  expect(selected).toEqual([]);
  expect(addBotAsked(live.workspaceId, "bots/nora")).toBe(false);
});

test("no partial answers for a repeated page or a departed reader", async () => {
  const query = async (): Promise<NotePage> => ({ kind: "noteQuery", rows: [mine], nextCursor: "again" });
  await expect(directoryRows(query, "bots/nora")).rejects.toThrow();
  await expect(directoryRows(query, "bots/nora", [], () => false)).rejects.toThrow();
});

test("a page that doesn't read by owner, a visitor's, keeps the older cards", async () => {
  const { live, queryNotes } = setup();
  const { container } = await mount({ ...live, botsByOwner: false }, root);
  expect(strip(container.textContent)).toContain("Legacy");
  expect(queryNotes).not.toHaveBeenCalled();
});

test("a name that looks like a handle is never proof of ownership", async () => {
  const { live } = setup();
  // The owner picker still returns @nora when the account has no verified handle.
  await mount({ ...live, botOwnerHandle: "" }, owner);
  expect(all("bots-refresh-all")).toHaveLength(0);
  expect(all("bots-add")).toHaveLength(0);
});

test("replacing the next card while the first setup is sent stops the second send", async () => {
  const { live, queryNotes, files } = setup();
  const next = card("bots/nora/zed", "Zed", "@nora");
  queryNotes.mockImplementation(async ({ folder }) => ({
    kind: "noteQuery", nextCursor: null,
    rows: folder === "bots/nora" ? [mine, files.length ? { ...next, noteId: "new-card" } : next] : [],
  }));
  await mount(live, owner);
  await press(one("bots-refresh-all"));
  expect(files.map(f => f.split("\n")[0])).toEqual(["create bots/nora/forge/mail/nora.md"]);
  expect(one("bots-refresh-all-said").textContent).toContain("Zed");
});

test("a namesake in another folder keeps its own area when I open my bot", async () => {
  windowOf(1440);
  const { live, load } = setup();
  const other = card("bots/tess/forge", "Forge", "@tess");
  const myCard = { ...mine, properties: { ...mine.properties, mail_name: "forge-nora" } };
  live.source.queryNotes.mockResolvedValueOnce({ kind: "noteQuery", rows: [myCard], nextCursor: null });
  load.mockImplementation(async (folder): Promise<{ complete: true; notes: ListNote[] }> => ({
    complete: true,
    notes: folder === "areas" ? [
      { path: "areas/about.md", properties: { agents: ["Forge"] } },
      { path: "areas/sales/about.md", properties: { owner: "@tess", delegate: "Forge" } },
      { path: "areas/growth/about.md", properties: { owner: "Forge (@nora)" } },
    ]
      : folder === "bots" ? [myCard, other] : folder === "bots/nora/forge" ? [myCard] : [],
  }));
  await mount(live, owner);
  await press(one("areas-bot-Forge"));
  await press(one("bot-tab-settings"));
  await press(one("bot-panel-tab-works"));
  expect(all("bot-panel-area-areas/growth")).toHaveLength(1);
  expect(all("bot-panel-area-areas/sales")).toHaveLength(0);
});

test("open details keep successive cap changes and pick up removed fields", async () => {
  windowOf(1440);
  const { live, load } = setup();
  const saved: unknown[] = [];
  const listeners = new Set<() => void>();
  let paused = true;
  load.mockImplementation(async (folder): Promise<{ complete: true; notes: ListNote[] }> => ({
    complete: true,
    notes: folder === "areas" ? [{ path: "areas/about.md", properties: { agents: ["Forge"] } }, ...["sales", "growth"].map(name => ({ path: "areas/" + name + "/about.md", properties: { owner: "Forge" } }))]
      : folder.startsWith("bots") ? [{ ...mine, properties: { ...mine.properties, ...(paused ? { paused: "true" } : {}) } }] : [],
  }));
  const source = {
    ...live.source, subscribe: (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
    setProperties: async (_path: string, changes: readonly (readonly [string, unknown])[]) => { saved.push(changes[0][1]); return null; },
  };
  await mount({ ...live, source }, owner);
  await press(one("areas-bot-Forge"));
  expect(strip(one("bot-panel").textContent)).toContain("Resume");
  paused = false;
  await act(async () => { for (const signal of listeners) signal(); });
  expect(strip(one("bot-panel").textContent)).not.toContain("Resume");
  await press(one("bot-tab-settings"));
  await press(one("bot-panel-tab-works"));
  for (const [name, n] of [["Sales", "15"], ["Growth", "35"]]) {
    const input = one("bot-panel-cap-Weekly cap for " + name);
    await typeText(input, n);
    await key(input, "Enter");
  }
  expect(saved.at(-1)).toEqual(expect.arrayContaining(["areas/sales · 15%", "areas/growth · 35%"]));
});

test("a root environment link uses the viewer's nested Cloudflare bot for Add secret", async () => {
  windowOf(390);
  mockQuery = { note: "bots", environment: "web-app" };
  const { live, queryNotes, load } = setup();
  const cloud = { ...mine, properties: { ...CARD, holder: "Forge" } };
  queryNotes.mockImplementation(async ({ folder }) => ({
    kind: "noteQuery", rows: folder === "bots/nora" ? [cloud] : [], nextCursor: null,
  }));
  load.mockImplementation(async (folder): Promise<{ complete: true; notes: ListNote[] }> => ({
    complete: true,
    notes: folder === "bots/nora/environments"
      ? [{ path: folder + "/web-app.md", properties: { network: "allowlist", hosts: ["registry.npmjs.org"] } }] : [],
  }));
  const botRun = fakeIO(status("idle", 0));
  await mount({ ...live, botRun }, root);
  expect(queryNotes.mock.calls.map(([input]) => input.folder)).toEqual(["bots", "bots/nora"]);
  expect(all("env-panel")).toHaveLength(1);
  expect(all("env-secret-adding")).toHaveLength(1);
  expect(document.activeElement).toBe(one("env-secret-value"));
});

test("a mail conflict rechecks the card after reading the thread again", async () => {
  const { live, queryNotes } = setup();
  let reads = 0;
  const writes: string[] = [];
  const mail = { path: "bots/nora/forge/mail/nora.md", noteId: "thread", properties: {} };
  queryNotes.mockImplementation(async ({ folder }) => ({
    kind: "noteQuery", rows: folder.endsWith("/mail") ? [mail] : [reads < 2 ? mine : { ...mine, noteId: "changed" }], nextCursor: null,
  }));
  const result = await refreshAll({
    bots: botsOf("areas", [mine], "@nora"), notes: [mine], me: "@nora",
    own: { directory: { folder: "bots/nora", cards: [mine] }, source: live.source, root: "areas", compact: false },
    create: async () => { writes.push("unexpected create"); },
    io: {
      read: async () => ({ text: "# Mail with Forge\n", etag: String(++reads) }),
      write: async (_path, _text, etag) => { writes.push(String(etag)); throw new Error("conflict"); },
    },
  });
  expect(reads).toBe(2);
  expect(writes).toEqual(["1"]);
  expect(result).toContain("Refreshed 0 bots");
});

test.each([true, false])("a card replaced during opening never brings back stale tools, directory first=%s", async directoryFirst => {
  windowOf(1440);
  const { live, load, queryNotes } = setup();
  const listeners = new Set<() => void>();
  const source = { ...live.source, subscribe: (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; } };
  let releaseAreas!: () => void;
  const areas = new Promise<void>(done => { releaseAreas = done; });
  load.mockImplementation(async folder => {
    if (folder === "areas") await areas;
    return { complete: true, notes: folder === "areas" ? [] : [mine] };
  });
  await mount({ ...live, source }, owner);
  await press(one("areas-bot-Forge"));
  const replacement = { ...card("bots/nora/forge", "Replacement", "@tess"), noteId: "different" };
  let releaseDirectory!: () => void;
  const refresh = new Promise<void>(done => { releaseDirectory = done; });
  queryNotes.mockImplementation(async () => {
    await refresh;
    return { kind: "noteQuery", rows: [replacement], nextCursor: null };
  });
  await act(async () => { for (const signal of listeners) signal(); });
  if (directoryFirst) await act(async () => releaseDirectory());
  await act(async () => releaseAreas());
  expect(all("bot-panel")).toHaveLength(0);
  if (!directoryFirst) await act(async () => releaseDirectory());
  expect(all("areas-bot-Replacement")).toHaveLength(1);
  expect(all("areas-bot-Forge")).toHaveLength(0);
  expect(all("bots-refresh-all")).toHaveLength(0);
});
