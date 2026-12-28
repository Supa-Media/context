/**
 * @jest-environment jsdom
 */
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
// The app's note read (`useReadNote`) is Convex's `files.readNote` with the reads flag off: answered by this test's own
// `useAction` for it.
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

import type { NotePage, NoteQueryInput, NoteRow } from "@context/sdk";
import { all, entry, host, mount, one, press, strip, unmountAll, windowOf } from "./projectPage/fixtures";
import type { FolderListing } from "../features/console/files/types";
import { addBotAnswered, addBotAsked, askToAddBot } from "../features/console/files/folderPage/areas/addBotMemory";
import { directoryRows } from "../features/console/files/folderPage/areas/botDirectory";
import { FLAGS } from "@context/shared/src/flags.cjs";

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
    ...page, botsByOwner: true,
    source: { ...page.source, load, queryNotes },
    tasks: { ...page.tasks!, io: { ...page.tasks!.io, makeFolder: async (path: string) => { folders.push(path); } } },
  };
  return { live, folders, files, reads, queryNotes, load };
}

afterEach(() => { unmountAll(); addBotAnswered(); });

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
  queryNotes.mockResolvedValueOnce({ kind: "noteQuery", rows: [{ ...mine, noteId: "replacement" }], nextCursor: null });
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

test("the default is off and keeps legacy cards available", async () => {
  expect(FLAGS["app.bots-by-owner"]?.defaultOn).toBe(false);
  const { live, queryNotes } = setup();
  const { container } = await mount({ ...live, botsByOwner: false }, root);
  expect(strip(container.textContent)).toContain("Legacy");
  expect(queryNotes).not.toHaveBeenCalled();
});
