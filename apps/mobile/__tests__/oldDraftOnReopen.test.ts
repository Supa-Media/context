/** @jest-environment jsdom */
/* eslint-disable @typescript-eslint/no-explicit-any -- the stand-ins for the app's server and hooks are loose on purpose */
/**
 * A new note is first saved whole, with the editor's typing kept as a device
 * draft, and then joins live sync, which keeps typing in its own record. The
 * draft stayed behind. On reopening, the record was sent, the note's version
 * moved on, and the draft was offered as "Yours" against the person's own
 * newer words: "Keep mine" erased them (SUPA-456).
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConvexError } from "convex/values";
import * as Y from "yjs";
import "./gatewayActions";
import { ConsoleGrantCache } from "../features/agent/consoleGrantCache";
import { applyTextDiff } from "../features/console/collaboration/textEdits";
import { createSharedDoc, fromBase64, toBase64 } from "../features/console/presence/sharedDoc";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let mockCache: any;
let mockRefused = false;
const mockGrant = ({ workspaceId }: any, refresh: any = false) => mockCache.get(workspaceId, async () => {
  // A fresh whole-note save still mints its grant; a refused live sync is the refresh that fails.
  if (mockRefused && refresh !== false) throw new ConvexError({ code: "RATE_LIMITED", retryAfterMs: 1_800_000 });
  return { accessToken: "g", expiresAt: Date.now() + 3_600_000, scopes: [] };
}, refresh);
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockGrant }));
jest.mock("../features/offline/browserCopy", () => ({ useBrowserCopy: () => false }));
jest.mock("../features/offline/mirrorStore", () => ({ mirrorSupported: () => false, openMirrorStore: async () => null }));
const actions: any = {};
const bound: any = {};
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server");
  return { useQueries: () => ({}), useConvex: () => ({ query: async (ref: any) => getFunctionName(ref).endsWith(":listMyWorkspaces") ? [{ workspaceId: "w1", slug: "w1" }] : null }), useQuery: () => undefined, useMutation: () => async () => undefined,
    useAction: (ref: any) => { const name = getFunctionName(ref); bound[name] ??= (args: any) => actions[name]!(args); return bound[name]; } };
});
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { useCollaboration } from "../features/console/collaboration/useCollaboration";
import { legacyDraftFor } from "../features/console/collaboration/legacyDraft";
import { sendClosedNotes } from "../features/console/collaboration/closedNotes";
import { collaborationTransport } from "../features/console/collaboration/transport";
import { openStore } from "../features/offline/store";
import { scopedKeyFor } from "../features/offline/keys";
import { getDraft, putDraft } from "../features/offline/cache";

const PATH = "1-projects/note.md", START = "# Trip\n";
const RECORD = scopedKeyFor("collaboration", "private", "w1", PATH);
let files: any, room: any, server: any, revisions: Map<string, string>, replaced: Map<string, string>;
/** How long a read of the note takes, and a send to live sync. */
let readsIn = 600, sendsIn = 0;
const answer = (status: number, body: unknown) => ({ ok: status === 200, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
const etag = () => [...revisions.keys()].at(-1)!;
const revise = () => { revisions.set(`c2.doc-1.r${revisions.size + 1}`, server.snapshot()); };
const write = (text: string) => { server.doc.transact(() => applyTextDiff(server.text, server.markdown(), text), "server"); revise(); };
const noteNow = () => ({ path: PATH, text: server.markdown(), etag: etag(), visibility: "private", inherited: "private", exception: false, readOnly: false });
const tick = async (ms: number) => { await act(async () => { await jest.advanceTimersByTimeAsync(ms); }); };
const wait = async (ms: number) => { for (let at = 0; at < ms; at += 100) await tick(100); };

/** Closed after each test, passed or not: a note left open keeps the next test's words from being sent. */
const mounted = new Set<() => void>();
function mount() {
  mockCache = new ConsoleGrantCache("test");
  const root = createRoot(document.createElement("div"));
  function Probe() {
    files = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
    const { path, etag: at, status } = files.editor;
    room = useCollaboration({ workspaceId: "w1", endpoint: "https://g.example/mcp", path, scope: "private", editable: true,
      initialText: () => files.editor.draft, initialEtag: () => files.editor.etag, legacyDraft: () => legacyDraftFor(files.editor),
      enabled: at?.startsWith("c2.") === true && status !== "conflict",
      onText: (text) => files.setCollaborationDraft(text),
      onState: (state: any) => { if (state.status !== "loading") files.setCollaborationState(state); },
      onOwned: (where, owned) => files.setCollaborationOwned(where, owned) });
    return null;
  }
  act(() => root.render(createElement(Probe)));
  const unmount = () => { if (mounted.delete(unmount)) act(() => root.unmount()); };
  mounted.add(unmount);
  return unmount;
}
const open = async (ms: number) => { await act(async () => { files.select(PATH); }); await wait(ms); };
/** One keystroke, taken by whichever way of saving has the note now, as the app's editor sends it. */
const type = async (text: string) => { await act(async () => { if (room?.ready || room?.drafting) room.onChange(text); else files.setDraft(text); }); };
const typeWords = async (from: number, to: number) => {
  for (let n = from; n <= to; n += 1) { await type(`${files.editor.draft}w${String(n).padStart(3, "0")} `); await tick(500); }
};
const words = (from: number, to: number) => { let all = ""; for (let n = from; n <= to; n += 1) all += `w${String(n).padStart(3, "0")} `; return all; };
const draftOnDevice = () => getDraft(openStore(), "w1", PATH);
const sendClosed = () => sendClosedNotes(openStore(), { mine: () => true, online: () => true,
  transport: () => collaborationTransport("https://g.example", async () => { if (mockRefused) throw new ConvexError({ code: "RATE_LIMITED" }); return "g"; }) });

let shared: boolean;
beforeEach(() => {
  jest.useFakeTimers(); localStorage.clear();
  mockRefused = false; readsIn = 600; sendsIn = 0; shared = false; replaced = new Map(); revisions = new Map();
  server = createSharedDoc({}); write(START);
  actions["functions/files:listFiles"] = async () => ({ path: "", folderDefault: "private", truncated: false, manifestUsable: true, entries: [{ ...noteNow(), kind: "file", name: "note.md" }] });
  // Until its second save the note has no shared version, as a new note has none.
  actions["functions/files:readNote"] = async () => { await new Promise((done) => setTimeout(done, readsIn)); const note = noteNow(); return shared ? note : { ...note, etag: "stored-1" }; };
  actions["functions/files:writeNote"] = async ({ text, expectedEtag }: any) => {
    await new Promise((done) => setTimeout(done, 300));
    if (shared && expectedEtag !== etag()) throw new ConvexError({ code: "CONFLICT", message: "Changed.", currentEtag: etag() });
    write(text); shared = true;
    return { etag: etag(), conflictCheck: "atomic" };
  };
  (globalThis as any).fetch = async (url: any, init: any) => {
    if (!String(url).endsWith("/collaboration")) return answer(409, { error: "not_object" });
    if (mockRefused) return answer(401, {});
    const body = JSON.parse(init.body);
    if (sendsIn > 0) await new Promise((done) => setTimeout(done, sendsIn));
    if (body.update) { server.applyRemote(body.update); revise(); }
    if (body.replacement) {
      const key = JSON.stringify(body.replacement);
      if (!replaced.has(key)) {
        const base = new Y.Doc();
        Y.applyUpdate(base, fromBase64(revisions.get(body.replacement.expectedEtag)!));
        applyTextDiff(base.getText("note"), base.getText("note").toString(), body.replacement.text);
        replaced.set(key, toBase64(Y.encodeStateAsUpdate(base)));
      }
      server.applyRemote(replaced.get(key)); revise();
    }
    return answer(200, { documentId: "doc-1", update: server.snapshot(), text: server.markdown(), etag: etag(), applied: true });
  };
});
afterEach(() => { for (const unmount of [...mounted]) unmount(); jest.useRealTimers(); });

/** A new note typed straight through its first save and into live sync, which is refused. */
const typeNewNote = async () => {
  mockRefused = true;
  const unmount = mount(); await tick(1000);
  await open(1500);
  await typeWords(1, 60);
  await tick(3000);
  return unmount;
};

/** The draft as an app without the fix left it: where the note joined live sync, with `more` typed after. */
const leaveDraft = (more = "") => putDraft(openStore(), "w1", { path: PATH, text: joinedWith + more, baseEtag: joinedAt, savedAt: 0 });
let joinedWith = "", joinedAt = "";
/** Read as the app reads it: under the signed-in account, where the app files waiting work by account. */
const storedRecord = () => openStore().get(RECORD);
const recordNow = async () => JSON.parse((await storedRecord())!);
const newNote = async () => {
  const unmount = await typeNewNote();
  ({ text: joinedWith, baseEtag: joinedAt } = (await recordNow()).recovery.adopt);
  return unmount;
};
/** Opens the note, and says whether the two-version page showed at any point. */
const reopen = async (ms = 15_000) => {
  let conflict = false;
  await act(async () => { files.select(PATH); });
  for (let at = 0; at < ms; at += 100) { conflict ||= files.editor.status === "conflict"; await tick(100); }
  return conflict;
};
const ALL = START + words(1, 60);

test("the draft goes once live sync's saved copy holds all its words", async () => {
  const unmount = await newNote();
  expect(joinedWith).not.toBe(ALL);
  expect((await recordNow()).recovery.desired).toBe(ALL);
  expect(await draftOnDevice()).toBeNull();
  unmount();
});

test("the draft stays while live sync's copy could not be saved on the device", async () => {
  const real = Storage.prototype.setItem;
  const full = jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
    if (key.includes("collaboration") && key.endsWith(PATH)) throw new Error("full");
    real.call(this, key, value);
  });
  try {
    const unmount = await typeNewNote();
    expect(await storedRecord()).toBeNull();
    expect((await draftOnDevice())?.text).toMatch(/w030 /);
    unmount();
  } finally { full.mockRestore(); }
});

test("a word the record lacks keeps the draft, until the record has it", async () => {
  const unmount = await newNote();
  await leaveDraft("LATE ");
  await type(`${files.editor.draft}w061 `); await tick(1000);
  expect((await draftOnDevice())?.text).toBe(`${joinedWith}LATE `);
  await type(files.editor.draft.replace(joinedWith, `${joinedWith}LATE `)); await tick(1000);
  expect(await draftOnDevice()).toBeNull();
  unmount();
});

for (const left of [true, false]) for (const [first, read, send] of [["the read", 100, 2000], ["the send", 4000, 0]] as const) {
  test(`${left ? "a draft an older app left, " : ""}${first} finishes first: every word, and no older copy offered, twice over`, async () => {
    const unmount = await newNote(); unmount();
    if (left) await leaveDraft();
    mockRefused = false; readsIn = read; sendsIn = send;
    let again = mount();
    void sendClosed();
    const conflict = await reopen();
    const shown = files.editor.draft; again();
    again = mount();
    const later = await reopen(); again();
    expect({ conflict, later, shown, saved: server.markdown() }).toEqual({ conflict: false, later: false, shown: ALL, saved: ALL });
  });
}

test("a draft holding a word found nowhere else is kept, and offered with every other word", async () => {
  const unmount = await newNote(); unmount();
  await leaveDraft("LATE ");
  // Still refused: the record's words come first, and the draft waits.
  let again = mount();
  expect(await reopen(3000)).toBe(false);
  expect(files.editor.draft).toBe(ALL); again();
  expect((await draftOnDevice())?.text).toBe(`${joinedWith}LATE `);
  mockRefused = false;
  again = mount(); await reopen(); again();
  again = mount();
  expect(await reopen()).toBe(true);
  expect(files.editor.draft).toBe(ALL.replace(joinedWith, `${joinedWith}LATE `));
  again();
});

test("a draft with no sync record, and a real change by somebody else: both versions show", async () => {
  shared = true;
  await putDraft(openStore(), "w1", { path: PATH, text: `${START}mine `, baseEtag: etag(), savedAt: 0 });
  write(`${START}theirs `);
  const unmount = mount();
  expect(await reopen()).toBe(true);
  expect({ mine: files.conflict.mine, theirs: files.conflict.theirs }).toEqual({ mine: `${START}mine `, theirs: `${START}theirs ` });
  unmount();
});

for (const late of ["", "LATE "]) {
  test(`sync refused, an older draft${late && " with a word of its own"} and somebody else's change: every word typed here is kept`, async () => {
    const unmount = await newNote(); unmount();
    await leaveDraft(late);
    write(server.markdown().replace("# Trip", "# Trip PEER"));
    let again = mount(); await reopen(3000); again();
    mockRefused = false;
    again = mount(); await reopen(); again();
    // And once more after the words were sent, with another change by somebody else.
    write(`${server.markdown()}\nPEER AGAIN\n`);
    again = mount();
    const conflict = await reopen();
    expect(conflict).toBe(late !== "");
    if (conflict) {
      expect(files.conflict.theirs).toMatch(/PEER AGAIN/);
      await act(async () => { files.resolveWith(files.conflict.mine); }); await wait(10_000);
    }
    again();
    const typed = `${joinedWith}${late}${ALL.slice(joinedWith.length)}`.slice("# Trip".length);
    expect(server.markdown()).toContain(typed);
    if (!conflict) expect(server.markdown()).toMatch(/PEER AGAIN/);
  });
}

for (const left of [false, true]) {
  test(`a sentence deleted while sync is refused stays deleted, and no page shows${left ? ", with the draft still there" : ""}`, async () => {
    const unmount = await newNote();
    const without = ALL.replace("w010 w011 w012 ", "");
    await type(without); await tick(3000); unmount();
    if (left) await leaveDraft();
    let again = mount();
    expect(await reopen(3000)).toBe(false); again();
    mockRefused = false;
    for (let visit = 0; visit < 2; visit += 1) { again = mount(); expect(await reopen()).toBe(false); expect(files.editor.draft).toBe(without); again(); }
    expect(server.markdown()).toBe(without);
  });
}

test("a deleted sentence stays deleted beside a word only the draft holds", async () => {
  const unmount = await newNote();
  await leaveDraft("LATE ");
  await type(ALL.replace("w010 w011 w012 ", "")); await tick(3000); unmount();
  mockRefused = false;
  let again = mount(); await reopen(); again();
  again = mount();
  expect(await reopen()).toBe(true);
  expect(files.editor.draft).toBe(ALL.replace("w010 w011 w012 ", "").replace("w031 ", "w031 LATE "));
  again();
});
