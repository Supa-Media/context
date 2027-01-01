/** @jest-environment jsdom */
/* eslint-disable @typescript-eslint/no-explicit-any -- the stand-ins for the app's server and hooks are loose on purpose */
/**
 * Words typed while sync is refused, on a note this device has no shared
 * document for, are kept in the note's sync record. Reopening the note showed
 * a copy or the server's version without them, and the next keystroke was
 * saved over them (SUPA-368). The app's real note-opening and sync code runs
 * here, against a stand-in server that merges a draft against the version it
 * was typed on, as the gateway does.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConvexError } from "convex/values";
import "./gatewayActions";
import { ConsoleGrantCache } from "../features/agent/consoleGrantCache";
import { createSharedDoc, fromBase64, toBase64 } from "../features/console/presence/sharedDoc";
import { applyTextDiff } from "../features/console/collaboration/textEdits";
import { SYNC_REFUSED } from "../features/console/collaboration/useCollaboration";
import { saveChip } from "../features/console/files/status";
import * as Y from "yjs";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let mockCache: any;
/** How sync is being refused: the hourly limit, the service failing, this person's access gone, or not at all. */
let mockRefused: "limit" | "503" | "403" | null = null;
let mockCopy = false;
let mockApp = false;
let mockKept: any = null;
const mockGrant = ({ workspaceId }: any, refresh: any = false) => mockCache.get(workspaceId, async () => {
  if (mockRefused === "limit") throw new ConvexError({ code: "RATE_LIMITED", retryAfterMs: 1_800_000 });
  return { accessToken: "g", expiresAt: Date.now() + 3_600_000, scopes: [] };
}, refresh);
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockGrant }));
jest.mock("../features/offline/browserCopy", () => ({ useBrowserCopy: () => mockCopy }));
jest.mock("../features/offline/mirrorStore", () => ({ mirrorSupported: () => false, openMirrorStore: async () => null }));
// The apps' device copy is a stand-in here: editable, and shown before the server answers.
jest.mock("../features/offline/offlineNotes/api", () => {
  const real: any = jest.requireActual("../features/offline/offlineNotes/api");
  return { ...real, buildOfflineNotesApi: (inputs: any) => {
    const api = real.buildOfflineNotesApi(inputs);
    return mockApp ? { ...api, deviceFirst: true, instantCopy: async () => mockKept } : api;
  } };
});
const actions: any = {};
const bound: any = {};
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server");
  return { useQueries: () => ({}), useConvex: () => ({ query: async () => null }), useQuery: () => undefined, useMutation: () => async () => undefined,
    useAction: (ref: any) => { const name = getFunctionName(ref); bound[name] ??= (args: any) => actions[name]!(args); return bound[name]; } };
});
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { useCollaboration } from "../features/console/collaboration/useCollaboration";
import { legacyDraftFor } from "../features/console/collaboration/legacyDraft";
import { getOutbox, putOutbox } from "../features/offline/cache";
import { openStore } from "../features/offline/store";
import { scopedKeyFor } from "../features/offline/keys";

const PATH = "1-projects/note.md", BASE = "# Note\n\nbase\n", ETAG = "c2.doc-1.r1";
const NOTE = { path: PATH, text: BASE, etag: ETAG, visibility: "private", inherited: "private", exception: false, readOnly: false };
let files: any, room: any, server: any;
let note: any, readFails: any, editable: boolean, sent: any[], revisions: Map<string, string>;
/** How long the server takes to answer, whether its answers get lost on the way, and the replacements it remembers. */
let answersIn = 0, answersLost = false, replaced: Map<string, string>;
const answer = (status: number, body: unknown) => ({ ok: status === 200, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
const etag = () => [...revisions.keys()].at(-1)!;
const revise = () => { revisions.set(`c2.doc-1.r${revisions.size + 1}`, server.snapshot()); };
/** Somebody else's edit, saved on the server. */
const peerWrites = (text: string) => { server.doc.transact(() => applyTextDiff(server.text, server.markdown(), text), "server"); revise(); note = { ...note, text, etag: etag() }; };
const tick = async (ms: number) => { await act(async () => { await jest.advanceTimersByTimeAsync(ms); }); };

function mount() {
  mockCache = new ConsoleGrantCache("test");
  const root = createRoot(document.createElement("div"));
  function Probe() {
    files = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: editable });
    const { path, etag, status } = files.editor;
    room = useCollaboration({ workspaceId: "w1", endpoint: "https://g.example/mcp", path, scope: "private", editable,
      initialText: () => files.editor.draft, initialEtag: () => files.editor.etag, legacyDraft: () => legacyDraftFor(files.editor),
      enabled: etag?.startsWith("c2.") === true && status !== "conflict",
      onText: (text) => files.setCollaborationDraft(text),
      onState: (state: any) => { if (state.status !== "loading") files.setCollaborationState(state); },
      onOwned: (at, owned) => files.setCollaborationOwned(at, owned) });
    return null;
  }
  act(() => root.render(createElement(Probe)));
  return () => act(() => root.unmount());
}

beforeEach(() => {
  jest.useFakeTimers(); localStorage.clear();
  note = NOTE; readFails = null; editable = true; sent = []; mockRefused = null; answersIn = 0; answersLost = false; replaced = new Map();
  server = createSharedDoc({}); server.doc.transact(() => server.text.insert(0, BASE), "server");
  revisions = new Map(); revise();
  actions["functions/files:listFiles"] = async () => ({ path: "", folderDefault: "private", truncated: false, manifestUsable: true, entries: [{ ...NOTE, kind: "file", name: "note.md" }] });
  actions["functions/files:readNote"] = async () => { await new Promise((done) => setTimeout(done, 600)); if (readFails) throw readFails; return note; };
  (globalThis as any).fetch = async (url: any, init: any) => {
    if (!String(url).endsWith("/collaboration")) return answer(409, { error: "not_object" });
    const body = JSON.parse(init.body);
    if (body.update || body.replacement) sent.push(body);
    if (mockRefused === "503" || mockRefused === "403") return answer(Number(mockRefused), { error: "refused" });
    if (body.update) { server.applyRemote(body.update); revise(); }
    if (body.replacement) {
      // The same replacement again is the same edit, as `replaceText` in `@context/collaboration` has it.
      const key = JSON.stringify(body.replacement);
      if (!replaced.has(key)) {
        const base = new Y.Doc();
        Y.applyUpdate(base, fromBase64(revisions.get(body.replacement.expectedEtag)!));
        applyTextDiff(base.getText("note"), base.getText("note").toString(), body.replacement.text);
        replaced.set(key, toBase64(Y.encodeStateAsUpdate(base)));
      }
      server.applyRemote(replaced.get(key));
      revise();
    }
    const reply = { documentId: "doc-1", update: server.snapshot(), text: server.markdown(), etag: etag(), applied: true };
    if (answersIn > 0) await new Promise((done) => setTimeout(done, answersIn));
    if (answersLost) throw new TypeError("Failed to fetch");
    return answer(200, reply);
  };
});
afterEach(() => { jest.useRealTimers(); });

const SURFACES = ["plain browser tab", "browser tab with app.browser-copy", "iPhone or Mac app, device copy first"];
const on = (surface: string) => {
  mockCopy = surface.includes("browser-copy"); mockApp = surface.includes("device copy"); mockKept = { value: NOTE, cachedAt: 0 };
};
const wait = async (ms: number) => { for (let at = 0; at < ms; at += 100) await tick(100); };
const open = async (ms: number) => { await act(async () => { files.select(PATH); }); await wait(ms); };
/** What one tab held in memory is gone with its page (`tabCopies.ts`). */
const reloaded = () => { if (!mockApp) window.dispatchEvent(new StorageEvent("storage", { key: null })); };
/** One visit's typing while sync is refused, then the page is reloaded. */
const typeThenReload = async (refused: "limit" | "503", text: string) => {
  mockRefused = refused;
  const unmount = mount(); await tick(1000);
  await open(5000);
  await act(async () => { room.onChange(text); }); await tick(20_000);
  unmount(); reloaded();
  const again = mount(); await tick(1000);
  return again;
};
/** Sync works again, and the note is opened once more: what the server ends up with. */
const syncAgain = async (unmount: () => void) => {
  unmount(); mockRefused = null; reloaded();
  const last = mount(); await tick(1000);
  await open(0); await tick(60_000);
  return last;
};

for (const refused of ["limit", "503"] as const) for (const surface of SURFACES) {
  test(`${surface}, ${refused}: typing kept while sync is refused survives a reload`, async () => {
    on(surface);
    let unmount = await typeThenReload(refused, `${BASE}FIRST `);
    await open(1800);
    const afterReload = files.editor.draft;
    await act(async () => { room.onChange(`${afterReload}SECOND`); }); await tick(3000);
    unmount = await syncAgain(unmount);
    const saved = server.markdown(); unmount();
    expect({ afterReload, saved }).toEqual({ afterReload: `${BASE}FIRST `, saved: `${BASE}FIRST SECOND` });
    // Sent, the words leave the disk (`tabCopies.ts`).
    expect(Object.keys(localStorage).filter((key) => key.includes("collaboration"))).toEqual([]);
  });
}

for (const surface of SURFACES) {
  test(`${surface}: with nothing typed after the reload, the words show from the first text on screen and are never taken away`, async () => {
    on(surface);
    const unmount = await typeThenReload("limit", `${BASE}FIRST `);
    await act(async () => { files.select(PATH); });
    const seen = new Set<string>();
    for (let at = 0; at < 40_000; at += 100) { if (files.editor.path === PATH) seen.add(files.editor.draft); await tick(100); }
    unmount();
    expect([...seen]).toEqual([`${BASE}FIRST `]);
  });

  test(`${surface}: a change made on the server meanwhile and the kept words both survive`, async () => {
    on(surface);
    let unmount = await typeThenReload("limit", `${BASE}FIRST `);
    peerWrites(`# Note\n\nPEER\nbase\n`);
    await open(3000);
    await act(async () => { room.onChange(`${files.editor.draft}SECOND`); }); await tick(3000);
    unmount = await syncAgain(unmount);
    const shown = files.editor.draft; unmount();
    expect(server.markdown()).toBe(`# Note\n\nPEER\nbase\nFIRST SECOND`);
    expect(shown).toBe(server.markdown());
  });

  test(`${surface}: a reload that returns the note without its shared version still shows the words, and they sync`, async () => {
    on(surface);
    let unmount = await typeThenReload("limit", `${BASE}FIRST `);
    note = { ...NOTE, etag: "stored-version-1" }; mockKept = { value: note, cachedAt: 0 };
    await open(1800);
    const afterReload = files.editor.draft;
    await act(async () => { room?.onChange(`${afterReload}SECOND`); }); await tick(3000);
    unmount = await syncAgain(unmount);
    unmount();
    expect({ afterReload, saved: server.markdown() }).toEqual({ afterReload: `${BASE}FIRST `, saved: `${BASE}FIRST SECOND` });
  });

  test(`${surface}: access gone while words waited closes the note and changes nothing on the server`, async () => {
    on(surface);
    const unmount = await typeThenReload("limit", `${BASE}FIRST `);
    mockRefused = "403"; readFails = new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
    await open(3000); await tick(60_000);
    expect({ path: files.editor.path, draft: files.editor.draft, saved: server.markdown() }).toEqual({ path: null, draft: "", saved: BASE });
    if (surface.includes("browser-copy")) expect(Object.keys(localStorage).filter((key) => key.includes("note") && !key.includes("collaboration") && key.includes(PATH) && localStorage.getItem(key)?.includes("base"))).toEqual([]);
    unmount();
  });
}

test("somebody who can no longer write the note sends nothing, and is not promised a sync", async () => {
  on("plain browser tab");
  const unmount = await typeThenReload("limit", `${BASE}FIRST `);
  editable = false; mockRefused = null; sent = [];
  await open(60_000);
  expect(sent).toEqual([]);
  expect(server.markdown()).toBe(BASE);
  expect(room.message).not.toMatch(/will sync|review/);
  expect(saveChip({ editor: files.editor, now: 0 })?.text).toBe("Not saved");
  unmount();
});

for (const refused of ["limit", "503"] as const) {
  test(`${refused}: the message and the save mark agree while sync is refused, and both clear once the words sync`, async () => {
    on("browser tab with app.browser-copy");
    const unmount = await typeThenReload(refused, `${BASE}FIRST `);
    await open(20_000);
    expect(room.message).toBe(SYNC_REFUSED);
    expect(saveChip({ editor: files.editor, now: 0 })?.text).toBe("Queued");
    await act(async () => { room.onChange(`${files.editor.draft}SECOND`); }); await tick(5000);
    expect(room.message).toBe(SYNC_REFUSED);
    expect(saveChip({ editor: files.editor, now: 0 })?.text).toBe("Queued");
    const last = await syncAgain(unmount);
    expect(room.message).toBeUndefined();
    expect(saveChip({ editor: files.editor, now: 0 })?.text).toBe("Saved");
    expect(server.markdown()).toBe(`${BASE}FIRST SECOND`);
    last();
  });
}

// The loss came from typing again within about 30 seconds of the reload, so the waits run past it.
for (const surface of SURFACES) {
  test.each([100, 300, 500, 700, 1200, 2500, 6000, 15_000, 29_000, 31_000, 45_000])(`${surface}: typing again %d ms after the reload loses nothing`, async (pause) => {
    on(surface);
    let unmount = await typeThenReload("limit", `${BASE}FIRST `);
    await open(pause);
    // Nobody can type before the note is up, or into a held copy: they type the moment they can.
    for (let i = 0; i < 20 && (files.editor.path !== PATH || files.editor.readOnly || !room); i += 1) await tick(100);
    await act(async () => { room.onChange(`${files.editor.draft}SECOND`); }); await tick(3000);
    unmount = await syncAgain(unmount); unmount();
    expect(server.markdown()).toBe(`${BASE}FIRST SECOND`);
  });
}

const times = (text: string, word: string) => text.split(word).length - 1;
/** Somebody types `x` every 200 ms for `ms`, on whatever the editor shows. Returns how many. */
const typeOn = async (ms: number) => {
  let keys = 0;
  for (let at = 0; at < ms; at += 200) { keys += 1; await act(async () => { room.onChange(`${files.editor.draft}x`); }); await wait(200); }
  return keys;
};

test.each([true, false])("a queued copy is reconciled only when its words are carried by the refused draft (matches: %s)", async (matches) => {
  on("browser tab with app.browser-copy");
  mockRefused = "503";
  const old = `${BASE}w0 w1 w2 w3 w4 w5 `;
  const full = `${old}w6 w7 w8 w9 w10 w11 w12 w13`;
  const queued = matches ? old : `${BASE}independent words`;
  const store = openStore();
  await putOutbox(store, { version: 1, workspaceId: "w1", ops: [], writes: [{ path: PATH, text: queued, baseEtag: ETAG, queuedAt: 1, updatedAt: 1, state: "pending", attempts: 0 }] });
  await store.set(scopedKeyFor("collaboration", "private", "w1", PATH), JSON.stringify({ version: 1, documentId: "doc-1", etag: ETAG, snapshot: "", pending: [], recovery: { baseline: BASE, desired: old, baseEtag: ETAG, offline: true } }));
  expect((await getOutbox(store, "w1")).writes.map((w) => w.text)).toEqual([queued]);
  const unmount = mount(); await tick(1000); await open(5000);
  expect(files.editor.draft).toBe(old);
  await act(async () => { room.onChange(full); }); await tick(5000);
  expect((await getOutbox(store, "w1")).writes.map((w) => w.text)).toEqual([queued]);
  expect(server.markdown()).toBe(BASE);
  mockRefused = null; await tick(60_000);
  expect(server.markdown()).toBe(full);
  expect((await getOutbox(store, "w1")).writes.map((w) => w.text)).toEqual(matches ? [] : [queued]);
  unmount();
});

test("an older queued copy already diverged from a recovery is cleared once the recovery lands", async () => {
  on("browser tab with app.browser-copy");
  mockRefused = "503";
  const older = `${BASE}w0 w1 w2 w3 w4 w5 `;
  const newer = `${older}w6 w7 w8 w9`;
  const store = openStore();
  await putOutbox(store, { version: 1, workspaceId: "w1", ops: [], writes: [{ path: PATH, text: older, baseEtag: ETAG, queuedAt: 1, updatedAt: 1, state: "pending", attempts: 0 }] });
  await store.set(scopedKeyFor("collaboration", "private", "w1", PATH), JSON.stringify({ version: 1, documentId: "doc-1", etag: ETAG, snapshot: "", pending: [], recovery: { baseline: BASE, desired: newer, baseEtag: ETAG, offline: true } }));
  const unmount = mount(); await tick(1000); await open(5000);
  expect(files.editor.draft).toBe(newer);
  expect((await getOutbox(store, "w1")).writes.map((w) => w.text)).toEqual([older]);
  expect(server.markdown()).toBe(BASE);
  mockRefused = null; await tick(60_000);
  expect(server.markdown()).toBe(newer);
  expect((await getOutbox(store, "w1")).writes.map((w) => w.text)).toEqual([]);
  unmount();
});

test("an independently diverged queued copy is kept when a different recovery lands", async () => {
  on("browser tab with app.browser-copy");
  mockRefused = "503";
  const queued = `${BASE}independent words`;
  const newer = `${BASE}w0 w1 w2 w3`;
  const store = openStore();
  await putOutbox(store, { version: 1, workspaceId: "w1", ops: [], writes: [{ path: PATH, text: queued, baseEtag: ETAG, queuedAt: 1, updatedAt: 1, state: "pending", attempts: 0 }] });
  await store.set(scopedKeyFor("collaboration", "private", "w1", PATH), JSON.stringify({ version: 1, documentId: "doc-1", etag: ETAG, snapshot: "", pending: [], recovery: { baseline: BASE, desired: newer, baseEtag: ETAG, offline: true } }));
  const unmount = mount(); await tick(1000); await open(5000);
  expect(files.editor.draft).toBe(newer);
  mockRefused = null; await tick(60_000);
  expect(server.markdown()).toBe(newer);
  expect((await getOutbox(store, "w1")).writes.map((w) => w.text)).toEqual([queued]);
  unmount();
});

// QA, SUPA-368: the next send was marked as made on the answer that had just come, with text that never had its new words.
for (const surface of SURFACES) for (const reload of [false, true]) {
  test(`${surface}, ${reload ? "after a reload" : "note left open"}: somebody else's saved words stay while typing goes on as sync returns`, async () => {
    on(surface); mockRefused = "503";
    let unmount = mount(); await tick(1000); await open(5000);
    await act(async () => { room.onChange(`${BASE}FIRST `); }); await tick(2000);
    peerWrites("# Note PEER\n\nbase\n");
    if (reload) { unmount(); unmount = mount(); await tick(1000); await open(3000); }
    answersIn = 150; mockRefused = null;
    const keys = await typeOn(20_000); await tick(40_000);
    const shown = files.editor.draft; unmount();
    expect(server.markdown()).toBe(`# Note PEER\n\nbase\nFIRST ${"x".repeat(keys)}`);
    expect(shown).toBe(server.markdown());
  }, 30_000);

  test(`${surface}, ${reload ? "after a reload" : "note left open"}: words the server took before its answer was lost are not put in twice`, async () => {
    on(surface); mockRefused = "503";
    let unmount = mount(); await tick(1000); await open(5000);
    await act(async () => { room.onChange(`${BASE}FIRST `); }); await tick(2000);
    answersLost = true; mockRefused = null;
    for (let i = 0; i < 400 && times(server.markdown(), "FIRST") === 0; i += 1) await tick(100);
    await tick(1000);
    peerWrites(server.markdown().replace("# Note", "# Note PEER"));
    if (reload) { unmount(); unmount = mount(); await tick(1000); await open(3000); }
    await act(async () => { room.onChange(`${files.editor.draft}MORE`); }); await tick(3000);
    answersLost = false; await tick(60_000); unmount();
    expect(server.markdown()).toBe("# Note PEER\n\nbase\nFIRST MORE");
  }, 30_000);

  test(`${surface}, ${reload ? "after a reload" : "note left open"}: a keystroke sent before the editor drew their words does not delete them`, async () => {
    on(surface); mockRefused = "503";
    let unmount = mount(); await tick(1000); await open(5000);
    await act(async () => { room.onChange(`${BASE}FIRST `); }); await tick(2000);
    peerWrites("# Note PEER\n\nbase\n");
    if (reload) { unmount(); unmount = mount(); await tick(1000); await open(3000); }
    // As the iPhone app's editor can: it lives in a web view, and goes on from its own text until the new one reaches it.
    const own = files.editor.draft; mockRefused = null;
    for (let i = 0; i < 400 && !files.editor.draft.includes("PEER"); i += 1) await tick(100);
    await act(async () => { room.onChange(`${own}x`); }); await tick(50);
    await act(async () => { room.onChange(`${own}xy`); }); await tick(50);
    await act(async () => { room.onChange(`${files.editor.draft}z`); });
    await tick(40_000); unmount();
    expect(server.markdown()).toBe("# Note PEER\n\nbase\nFIRST xyz");
  }, 30_000);
}

for (const surface of SURFACES) test(`${surface}: two sends of the same words out at once do not double anybody's words`, async () => {
  on(surface);
  let unmount = await typeThenReload("503", `${BASE}FIRST `);
  await open(3000);
  peerWrites("# Note PEER\n\nbase\n");
  answersIn = 800; mockRefused = null;
  // The window comes back while the note's own try is still out.
  await act(async () => { room.repair(); }); await tick(300);
  await act(async () => { room.repair(); room.onChange(`${files.editor.draft}MORE`); });
  await tick(60_000); unmount();
  expect(server.markdown()).toBe("# Note PEER\n\nbase\nFIRST MORE");
});

// A path outlives its note: one deleted, with another made at its name, left its words to cover the new one (SUPA-368).
const OTHER = "# Another note\n\nQuite other words.\n";
const EARLIER = "# Note\n\nbase\nOLD NOTE WORDS\n";
for (const surface of SURFACES) for (const copyOf of ["the new note", "the earlier note"]) {
  // A plain tab keeps no copy, and a held one is always of the last visit.
  if (copyOf === "the new note" ? surface.includes("browser-copy") : surface.includes("plain")) continue;
  test(`${surface}, holding a copy of ${copyOf}: words kept for an earlier note at this path do not cover a new one there`, async () => {
    on(surface);
    const unmount = await typeThenReload("503", EARLIER); unmount();
    note = { ...NOTE, text: OTHER, etag: "c2.doc-2.r1" };
    if (mockApp) mockKept = { value: copyOf === "the new note" ? note : NOTE, cachedAt: 0 };
    let again = mount(); await tick(1000); await open(6000);
    const opened = files.editor.draft;
    await act(async () => { room.onChange(`${files.editor.draft}NEW `); }); await tick(3000);
    // And once more, still refused: the new note's own words come back.
    again(); again = mount(); await tick(1000); await open(6000);
    const reopened = files.editor.draft;
    await act(async () => { room.onChange(`${files.editor.draft}TYPING`); }); await tick(3000);
    const other = createSharedDoc({});
    other.doc.transact(() => other.text.insert(0, OTHER), "server");
    (globalThis as any).fetch = async (_url: any, init: any) => {
      const body = JSON.parse(init.body ?? "{}");
      if (body.replacement && !body.replacement.expectedEtag.startsWith("c2.doc-2")) return answer(409, {});
      if (body.documentId && body.documentId !== "doc-2") return answer(409, {});
      if (body.update) other.applyRemote(body.update);
      if (body.replacement) applyTextDiff(other.text, other.markdown(), body.replacement.text);
      return answer(200, { documentId: "doc-2", update: other.snapshot(), text: other.markdown(), etag: "c2.doc-2.r2", applied: true });
    };
    mockRefused = null; await tick(70_000);
    const shown = files.editor.draft; again();
    expect({ opened, reopened, shown, saved: other.markdown() }).toEqual({ opened: OTHER, reopened: `${OTHER}NEW `, shown: `${OTHER}NEW TYPING`, saved: `${OTHER}NEW TYPING` });
    // The earlier note's words are still on the device, beside the new note's record.
    const aside = Object.keys(localStorage).filter((key) => key.includes("::superseded::doc-1"));
    expect(aside.map((key) => JSON.parse(localStorage.getItem(key)!).recovery.desired)).toEqual([EARLIER]);
  });
}
