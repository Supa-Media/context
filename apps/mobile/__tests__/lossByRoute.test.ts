/** @jest-environment jsdom */
/** SUPA-341 / SUPA-368: does a note made from a link lose typing more often than one made the usual way? Measurement, not a guard. */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConvexError } from "convex/values";
import { ConsoleGrantCache } from "../features/agent/consoleGrantCache";
import { createSharedDoc } from "../features/console/presence/sharedDoc";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let mockCache: any;
let mockLimited = false;
let mockCopy = true;
const mockGrant = ({ workspaceId }: any, refresh: any = false) => mockCache.get(workspaceId, async () => {
  if (mockLimited) throw new ConvexError({ code: "RATE_LIMITED", retryAfterMs: 1_800_000 });
  return { accessToken: "g", expiresAt: Date.now() + 3_600_000, scopes: [] };
}, refresh);
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockGrant }));
jest.mock("../features/offline/browserCopy", () => ({ useBrowserCopy: () => mockCopy }));
jest.mock("../features/offline/mirrorStore", () => ({ mirrorSupported: () => false, openMirrorStore: async () => null }));
const actions: any = {};
const bound: any = {};
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server");
  const client = { query: async () => null, watchQuery: () => ({ localQueryResult: () => ["notes.editor-ux-web"], onUpdate: () => () => {} }) };
  const of = (ref: any) => { const name = getFunctionName(ref); bound[name] ??= (args: any) => (actions[name] ?? (async () => null))(args); return bound[name]; };
  return { useQueries: () => ({}), useConvex: () => client, useQuery: () => undefined, useMutation: of, useAction: of };
});
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { useLinkedNote } from "../features/console/files/useLinkedNote";
import { useCollaboration } from "../features/console/collaboration/useCollaboration";
import { legacyDraftFor } from "../features/console/collaboration/legacyDraft";

type Doc = { id: string; rev: number; raw: number; shared: any };
let docs: Map<string, Doc>, made: number, files: any, room: any, linked: any, latency: number, writeC2 = false;
const HOME = "study/monday.md";
const fresh = (text: string): Doc => { const shared = createSharedDoc({}); shared.doc.transact(() => shared.text.insert(0, text), "server"); made += 1; return { id: `doc-${made}`, rev: 1, raw: 1, shared }; };
const c2 = (d: Doc) => `c2.${d.id}.r${d.rev}`;
const raw = (d: Doc) => `raw-${d.id}-${d.raw}`;
const put = (d: Doc, text: string) => { d.shared.doc.transact(() => { d.shared.text.delete(0, d.shared.text.length); d.shared.text.insert(0, text); }, "server"); d.rev += 1; d.raw += 1; };
const wait = () => new Promise((done) => setTimeout(done, latency));
const row = (path: string) => ({ path, visibility: "private", inherited: "private", exception: false, readOnly: false });
const reply = (status: number, body: unknown) => ({ ok: status === 200, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
/** Small steps: React draws only between them, and the app reads what is drawn. */
const tick = async (ms: number) => { for (let left = ms; left > 0; ) { const step = Math.min(ms - left < 4000 ? 50 : 250, left); left -= step; await act(async () => { await jest.advanceTimersByTimeAsync(step); }); } };

function mount() {
  mockCache = new ConsoleGrantCache("test");
  const root = createRoot(document.createElement("div"));
  function Probe() {
    files = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
    linked = useLinkedNote({ files, from: files.editor.path, allowed: true });
    const { path, etag, status } = files.editor;
    room = useCollaboration({ workspaceId: "w1", endpoint: "https://g.example/mcp", path, scope: "private", editable: true,
      initialText: () => files.editor.draft, initialEtag: () => files.editor.etag, legacyDraft: () => legacyDraftFor(files.editor),
      enabled: etag?.startsWith("c2.") === true && status !== "conflict", rename: files.renamed,
      onText: (text) => files.setCollaborationDraft(text),
      onState: (state: any) => { if (state.status !== "loading") files.setCollaborationState(state); },
      onOwned: (at, owned) => files.setCollaborationOwned(at, owned) } as any);
    return null;
  }
  act(() => root.render(createElement(Probe)));
  return () => act(() => root.unmount());
}
/** As `NoteEditor` decides it: may this person type now? */
const typable = () => files.editor.path !== null && files.opening === null && !files.editor.readOnly && 
  (room === undefined || room.ready !== false || room.drafting === true);
let conflicts = 0, renamedSync = 0;
async function type(change: (now: string) => string) {
  if (files.editor.status === "conflict") { conflicts += 1; await act(async () => { files.keepMine(); }); await tick(100); }
  for (let n = 0; !typable(); n += 1) { if (n > 900) throw new Error(`never typable: ${JSON.stringify({ e: files.editor, o: files.opening, r: room?.status, notice: files.notice })}`); await tick(100); }
  await act(async () => { (room?.onChange ?? files.setDraft)(change(files.editor.draft)); });
}

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => jest.useRealTimers());

function server() {
  docs = new Map(); made = 0;
  docs.set("index.md", fresh("# index\n")); docs.set(HOME, fresh("see [[Romans 8]]\n"));
  actions["functions/files:listFiles"] = async ({ path }: any) => {
    const seen = new Map<string, any>(); const prefix = path === "" ? "" : `${path}/`;
    for (const at of docs.keys()) if (at.startsWith(prefix)) { const rest = at.slice(prefix.length); const name = rest.split("/")[0]!; seen.set(name, { ...row(prefix + name), name, kind: rest.includes("/") ? "folder" : "file" }); }
    return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries: [...seen.values()] };
  };
  actions["functions/files:notePaths"] = async () => { await wait(); return { kind: "notePaths", paths: [...docs.keys()] }; };
  actions["functions/files:readNote"] = async ({ path }: any) => { await wait(); const d = docs.get(path); if (!d) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." }); return { ...row(path), text: d.shared.markdown(), etag: c2(d) }; };
  actions["functions/files:writeNote"] = async ({ path, text, expectedEtag }: any) => {
    await wait(); let d = docs.get(path); let again = false;
    if (expectedEtag === undefined) { if (d) throw new ConvexError({ code: "CONFLICT", message: "A file already exists at that path." }); d = fresh(text); docs.set(path, d); }
    else { again = true; if (!d || (expectedEtag !== c2(d) && expectedEtag !== raw(d))) throw new ConvexError({ code: "CONFLICT", message: "changed" }); put(d, text); }
    return { kind: "written", path, etag: writeC2 || again ? c2(d) : raw(d), bytes: text.length, conflictCheck: "conditional", forms: [] };
  };
  actions["functions/files:moveEntry"] = async ({ from, to }: any) => { await wait(); const d = docs.get(from)!; docs.delete(from); docs.set(to, d); return { kind: "moved", from, to, path: to, moved: 1, etag: c2(d) }; };
  (globalThis as any).fetch = async (url: any, init: any) => {
    if (!String(url).endsWith("/collaboration")) return reply(409, { error: "not_object" });
    const body = JSON.parse(init.body); const d = docs.get(body.path);
    if (!d) return reply(404, { error: "not_found" });
    if (body.update) { d.shared.applyRemote(body.update); d.rev += 1; }
    if (body.replacement) put(d, body.replacement.text);
    return reply(200, { documentId: d.id, update: d.shared.snapshot(), text: d.shared.markdown(), etag: c2(d), applied: true });
  };
}

const ROUTES = ["link", "new-note-titled", "new-note-renamed", "new-note-body-only", "named-note", "existing"] as const;
type Route = (typeof ROUTES)[number];
async function make(route: Route) {
  await act(async () => { files.select(HOME); }); await tick(4000);
  if (route === "link") { await act(async () => { linked.press("Romans 8"); }); }
  if (route === "named-note") { await act(async () => { files.createNote("study", "Romans 8"); }); }
  if (route === "existing") { docs.set("study/Romans 8.md", fresh("# Romans 8\n\n")); await act(async () => { files.select("study/Romans 8.md"); }); }
  if (route.startsWith("new-note")) { await act(async () => { files.createUntitled("study", "note"); }); }
  for (let n = 0; files.editor.path === HOME || files.editor.path === null; n += 1) { if (n > 300) throw new Error(`not made: ${route} ${files.notice}`); await tick(100); }
}
/** Mulberry32: the same timings for every route. */
const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

async function trial(route: Route, seed: number, limited: boolean) {
  jest.setSystemTime(new Date("2026-12-24T16:00:00Z")); localStorage.clear(); server();
  const r = rng(seed); latency = 150 + r() * 900;
  const t = { settle: 300 + r() * 3000, gap: 200 + r() * 4000, beforeReload: 300 + r() * 25_000, second: 300 + r() * 59_700, end: 500 + r() * 6000, later: 3000 + r() * 17_000 };
  mockLimited = limited;
  let unmount = mount(); await tick(1500);
  await make(route); await tick(t.settle);
  if (route === "new-note-titled") { await type((now) => now.replace(/^# .*$/m, "# Romans 8")); await tick(t.gap); }
  if (route === "new-note-renamed") {
    // The caret goes into the title, types it, and leaves: the app then renames the note itself (`useLinkedTitle.ts`).
    await act(async () => { files.setTitleCaret(true); }); await tick(200);
    await type((now) => now.replace(/^# .*$/m, "# Romans 8")); await tick(1500);
    await act(async () => { files.setTitleCaret(false); }); await tick(5000);
    await tick(t.settle + 1500);
    if (files.editor.path !== "study/Romans 8.md") throw new Error(`not renamed: ${files.editor.path} ${files.notice}`);
    renamedSync += room === undefined ? 0 : 1;
  }
  await type((now) => `${now}FIRST `); await tick(t.gap); await type((now) => `${now}MORE `); await tick(t.later); await type((now) => `${now}LATER `); await tick(t.beforeReload);
  const path = files.editor.path; unmount(); unmount = mount(); await tick(1000);
  await act(async () => { files.select(path); }); await tick(t.second);
  await type((now) => `${now.trimEnd()} SECOND`);
  const seen = /FIRST MORE LATER/.test(files.editor.draft);
  await tick(t.end); unmount(); mockLimited = false; unmount = mount(); await tick(1000);
  await act(async () => { files.select(path); }); await tick(60_000);
  const kept = docs.get(path)?.shared.markdown() ?? ""; unmount();
  return { seen, first: /FIRST/.test(kept) && /MORE/.test(kept) && /LATER/.test(kept), second: /SECOND/.test(kept), path, kept, t };
}

const ARM = process.env.ARM;
const N = Number(process.env.N ?? 3); const FROM = Number(process.env.FROM ?? 1);
for (const [copy, limited, c2w] of [[true, true, false], [true, true, true], [false, true, false], [true, false, false]] as const) {
  if (ARM && !ARM.split(",").includes(`${copy}-${limited}-${c2w}`)) continue;
  for (const route of ROUTES) {
    if (process.env.ONLY && !process.env.ONLY.split(",").includes(route)) continue;
    test(`copy=${copy} refused=${limited} writeC2=${c2w} ${route}`, async () => {
      mockCopy = copy; writeC2 = c2w; let lost = 0, lost2 = 0, unseen = 0; conflicts = 0; renamedSync = 0; let example: any;
      const waits: string[] = []; for (let s = FROM; s < FROM + N; s += 1) { const got = await trial(route, s, limited); waits.push(`${Math.round(got.t.second / 1000)}${got.first ? "" : "L"}`); if (!got.first) { lost += 1; example ??= got; } if (!got.second) { lost2 += 1; example ??= got; } if (!got.seen) unseen += 1; }
      process.stdout.write(`RESULT copy=${copy} refused=${limited} writeC2=${c2w} ${route}: first-words lost ${lost}/${N}, missing on screen ${unseen}/${N}, second lost ${lost2}/${N}, conflict shown ${conflicts}, syncing after rename ${renamedSync}; seconds waited before typing again (L = lost): ${waits.join(" ")}${example ? " e.g. " + JSON.stringify(example) : ""}\n`);
      expect(true).toBe(true);
    }, 280_000);
  }
}
