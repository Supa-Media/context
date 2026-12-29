/**
 * @jest-environment jsdom
 */
/** File waiting edits by account. */
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexError } from "convex/values";
import * as Y from "yjs";
import { setCurrentAccount } from "../features/offline/account";
import { getOutbox, putOutbox, waitingOnDevice } from "../features/offline/cache";
import { filedKey, everyonesRecords } from "../features/offline/filed";
import { forgetLocalCopies } from "../features/offline/forget";
import { keyFor, scopedKeyFor } from "../features/offline/keys";
import { listOlderEdits, liveWords, removeOlderEdit, type OlderEdit } from "../features/offline/olderEdits";
import { emptyOutbox, enqueue, queueFolderRemoval, queueMove, queueRemoval, type Outbox } from "../features/offline/outbox";
import { openStore } from "../features/offline/store";
import { checkOlderEdits, checkOlderEditsWithStatus, discardOlderEdit, lookAt, sendOlderEdit, type CheckedEdit, type OlderEditsIO } from "../features/console/files/olderEdits/actions";
import { OlderEditPage } from "../features/console/files/olderEdits/OlderEditPage";
import { OlderEditRows } from "../features/console/files/olderEdits/OlderEditRows";
import { useOlderEditsState, type OlderEditsView } from "../features/console/files/olderEdits/useOlderEditsState";
import { afterPushedPage } from "../features/design/components/PushedPage";
import { compactSync, syncSegments, syncSheetSections } from "../features/console/files/status";
import { noteSays } from "../features/console/layout/noteSays";
import { ThemeProvider } from "../features/design/theme";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WS = "wShared";
const refusal = (code: string) => new ConvexError({ code, message: code });

let notes: Record<string, { text: string; etag: string; readOnly?: boolean; encrypted?: boolean }>;
let folders: string[];
let asked: string[];
let editor: boolean;
let down: boolean;

function io(over: Partial<OlderEditsIO> = {}): OlderEditsIO {
  const online = () => {
    if (down) throw new TypeError("Network request failed");
  };
  return {
    store: openStore(),
    workspaceId: WS,
    canEdit: () => editor,
    readNote: async (path) => {
      online();
      const note = notes[path];
      if (note === undefined) throw refusal("FILE_NOT_FOUND");
      return { path, text: note.text, etag: note.etag, readOnly: note.readOnly ?? false, encrypted: note.encrypted ?? false };
    },
    listFolder: async (path) => {
      online();
      const inside = folders.filter((one) => (path === "" ? !one.includes("/") : one.startsWith(`${path}/`) && !one.slice(path.length + 1).includes("/")));
      return { entries: inside.map((one) => ({ kind: "folder", path: one, readOnly: false })) as never };
    },
    sendWrite: async (write) => {
      asked.push(`write ${write.path} ${write.baseEtag}`);
      if (down) return { kind: "failed", message: "" };
      if ((notes[write.path]?.etag ?? null) !== write.baseEtag) return { kind: "conflict", message: "" };
      notes[write.path] = { text: write.text, etag: "sent" };
      return { kind: "written", etag: "sent", conflictCheck: "conditional" };
    },
    sendOp: async (op) => {
      asked.push(`${op.kind} ${op.path} ${op.baseEtag}`);
      if (down) return { kind: "failed", message: "" };
      if (op.baseEtag !== null && notes[op.path]?.etag !== op.baseEtag) return { kind: "conflict", message: "" };
      return { kind: "done", ...(op.to === undefined ? {} : { to: op.to }) };
    },
    ...over,
  };
}

const queue = async (box: Outbox) => localStorage.setItem(filedKey(null, keyFor("outbox", WS)), JSON.stringify(box));
const write = (path: string, text: string, baseEtag: string | null, box = emptyOutbox(WS)) => enqueue(box, { path, text, baseEtag, now: 1 });
const move = (path: string, to: string, etag: string, box = emptyOutbox(WS)) => queueMove(box, { id: `m-${path}`, path, to, etag, now: 2, coalesce: true })!;
const trash = (path: string, etag: string, box = emptyOutbox(WS)) => queueRemoval(box, { id: `t-${path}`, kind: "trash", path, etag, now: 3, coalesce: true })!.outbox;
const trashFolder = (path: string, box = emptyOutbox(WS)) => queueFolderRemoval(box, { id: `ft-${path}`, path, kind: "trash", now: 4 })!;

const shown = async (over?: Partial<OlderEditsIO>) => (await checkOlderEdits(io(over))).map(({ edit }) => edit.id);
const first = async (): Promise<CheckedEdit> => (await checkOlderEdits(io()))[0]!;
const waiting = async () => (await listOlderEdits(openStore(), WS)).length;

beforeEach(() => {
  localStorage.clear();
  setCurrentAccount("two");
  notes = { "Projects/plan.md": { text: "Now", etag: "v1" } };
  folders = ["Projects", "Home"];
  asked = [];
  editor = true;
  down = false;
});

describe("file waiting edits by account, part 1", () => {
  test("file waiting edits by account 1", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    const draft = (text: string) => localStorage.setItem(filedKey(null, keyFor("draft", WS, "Projects/plan.md")), JSON.stringify({ path: "Projects/plan.md", text, baseEtag: "v1", savedAt: 1 }));
    draft("Words");
    expect(await waiting()).toBe(1);
    draft("Other words");
    expect(await waiting()).toBe(2);
  });

  test("file waiting edits by account 2", async () => {
    const doc = new Y.Doc();
    const saved = () => Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
    doc.getText("note").insert(0, "One");
    const snapshot = saved();
    let update = "";
    doc.on("update", (bytes: Uint8Array) => { update = Buffer.from(bytes).toString("base64"); });
    doc.getText("note").insert(3, " two");
    const record = { version: 1, documentId: "d", etag: "c2.d.r", snapshot, pending: [{ id: "1", update }] };
    expect(liveWords(JSON.stringify(record))).toEqual({ text: "One two", baseEtag: "c2.d.r" });
    doc.getText("note").insert(7, " three");
    expect(liveWords(JSON.stringify({ ...record, pending: [{ id: "2", update }] }))).toBeNull();
    expect(liveWords("{")).toBeNull();
    localStorage.setItem(filedKey(null, scopedKeyFor("collaboration", "team", WS, "Projects/plan.md")), JSON.stringify(record));
    expect((await listOlderEdits(openStore(), WS)).map((one) => one.kind === "text" && one.text)).toEqual(["One two"]);
  });

  test("file waiting edits by account 3", async () => {
    await putOutbox(openStore(), write("Projects/plan.md", "Mine", "v1"));
    localStorage.setItem(filedKey("one", keyFor("outbox", WS)), JSON.stringify(write("Projects/plan.md", "Words here", "v1")));
    localStorage.setItem(filedKey(null, keyFor("outbox", "wOther")), JSON.stringify(write("Projects/plan.md", "Elsewhere", "v1", emptyOutbox("wOther"))));
    expect(await waiting()).toBe(0);
  });

  test("file waiting edits by account 4", async () => {
    await queue(trash("Home/list.md", "h1", write("Projects/b.md", "B", "b1", write("Projects/plan.md", "Words", "v1"))));
    await putOutbox(openStore(), write("Projects/plan.md", "Words", "v1"));
    const all = await listOlderEdits(openStore(), WS);
    await removeOlderEdit(openStore(), all.find((one) => one.path === "Projects/plan.md")!);
    expect((await listOlderEdits(openStore(), WS)).map((one) => one.path)).toEqual(["Projects/b.md", "Home/list.md"]);
    expect((await getOutbox(openStore(), WS)).writes).toHaveLength(1);
  });

  test("file waiting edits by account 5", async () => {
    const key = filedKey(null, keyFor("draft", WS, "Projects/plan.md"));
    const draft = (text: string) => localStorage.setItem(key, JSON.stringify({ path: "Projects/plan.md", text, baseEtag: "v1", savedAt: 1 }));
    draft("Read");
    const [edit] = await listOlderEdits(openStore(), WS);
    draft("Typed since");
    await removeOlderEdit(openStore(), edit as OlderEdit);
    expect(localStorage.getItem(key)).toContain("Typed since");
  });
});

describe("file waiting edits by account, part 2", () => {
  test("file waiting edits by account 6", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    expect(await shown()).toHaveLength(1);
  });

  test.each([
    ["1", () => { notes = {}; }],
    ["2", () => { notes["Projects/plan.md"]!.readOnly = true; }],
    ["3", () => { notes["Projects/plan.md"]!.encrypted = true; }],
    ["4", () => { editor = false; }],
    ["5", () => { down = true; }],
    ["6", () => { setCurrentAccount(null); }],
    ["7", () => { notes["Projects/plan.md"]!.text = "Words"; }],
  ])("file waiting edits by account, case %s", async (_when, change) => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    change();
    expect(await shown()).toEqual([]);
    setCurrentAccount("two");
    expect(await waiting()).toBe(1);
  });

  test("file waiting edits by account 7", async () => {
    await queue(write("Home/new.md", "Words", null, write("Hidden/new.md", "Words", null)));
    expect(await shown()).toEqual(["text:Home/new.md:0"]);
  });

  test("file waiting edits by account 8", async () => {
    await queue(move("Projects/plan.md", "Hidden/plan.md", "v1"));
    expect(await shown()).toEqual([]);
    await queue(move("Projects/plan.md", "Home/plan.md", "v1"));
    expect(await shown()).toEqual(["change:m-Projects/plan.md"]);
  });

  test("file waiting edits by account 9", async () => {
    await queue(trashFolder("Projects", trash("Projects/plan.md", "v1", write("Projects/plan.md", "Words", "v1"))));
    expect(await shown()).toEqual(["text:Projects/plan.md:0"]);
    await discardOlderEdit(io(), await first());
    expect(await shown()).toEqual(["change:t-Projects/plan.md", "change:ft-Projects"]);
  });
});

describe("file waiting edits by account, part 3", () => {
  test("file waiting edits by account 10", async () => {
    await queue(write("Projects/plan.md", "Words", "v0"));
    const seen = await first();
    expect(seen.changed).toBe(true);
    down = true;
    expect(await sendOlderEdit(io(), seen)).toEqual({ kind: "failed" });
    expect(await waiting()).toBe(1);
    down = false;
    expect(await sendOlderEdit(io(), seen)).toEqual({ kind: "sent", path: "Projects/plan.md" });
    expect(asked).toEqual(["write Projects/plan.md v1"]);
    expect(await waiting()).toBe(0);
  });

  test("file waiting edits by account 11", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    const seen = await first();
    notes["Projects/plan.md"] = { text: "Newer", etag: "v2" };
    const result = await sendOlderEdit(io(), seen);
    expect(result).toMatchObject({ kind: "changed", look: { changed: true, now: { text: "Newer", etag: "v2" } } });
    expect(asked).toEqual([]);
    expect(await waiting()).toBe(1);
  });

  test("file waiting edits by account 12", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    const seen = await first();
    const result = await sendOlderEdit(io({
      sendWrite: async () => {
        notes["Projects/plan.md"] = { text: "Newer", etag: "v2" };
        return { kind: "conflict", message: "" };
      },
    }), seen);
    expect(result).toMatchObject({ kind: "changed", look: { now: { etag: "v2" } } });
    expect(await waiting()).toBe(1);
  });

  test("file waiting edits by account 13", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    const seen = await first();
    notes = {};
    expect(await sendOlderEdit(io(), seen)).toEqual({ kind: "gone" });
    expect(await discardOlderEdit(io(), seen)).toBe("gone");
    expect(asked).toEqual([]);
    expect(await waiting()).toBe(1);
  });

  test("file waiting edits by account 14", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    const seen = await first();
    const asks2 = io();
    await asks2.store.keys();
    setCurrentAccount("one");
    expect(await sendOlderEdit(asks2, seen)).toEqual({ kind: "gone" });
    expect(await discardOlderEdit(asks2, seen)).toBe("gone");
    expect(asked).toEqual([]);
  });

  test("file waiting edits by account 15", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    const seen = await first();
    const slow = io();
    await slow.store.keys();
    const read = slow.readNote;
    slow.readNote = async (path) => {
      const note = await read(path);
      setCurrentAccount("one");
      return note;
    };
    expect(await sendOlderEdit(slow, seen)).toEqual({ kind: "gone" });
    expect(asked).toEqual([]);
  });

  test("file waiting edits by account 16", async () => {
    await queue(write("Home/new.md", "Words", null));
    const seen = await first();
    notes["Home/new.md"] = { text: "Already", etag: "n1" };
    expect(await sendOlderEdit(io(), seen)).toMatchObject({ kind: "changed", look: { now: { text: "Already" }, changed: true } });
    expect(asked).toEqual([]);
  });

  test("file waiting edits by account 17", async () => {
    await queue(trash("Projects/plan.md", "v0"));
    expect(await sendOlderEdit(io(), await first())).toEqual({ kind: "sent", path: null });
    expect(asked).toEqual(["trash Projects/plan.md v1"]);
  });

  test("file waiting edits by account 18", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    const [edit] = await listOlderEdits(openStore(), WS);
    down = true;
    expect(await lookAt(io(), edit!)).toBe("unknown");
  });
});

test("file waiting edits by account 19", async () => {
  await queue(write("Projects/plan.md", "Words", "v1"));
  expect(await waitingOnDevice(openStore(), null)).toEqual({ pending: 0, conflicted: 0, rejected: 0 });
  await forgetLocalCopies();
  setCurrentAccount("two");
  expect((await everyonesRecords(openStore())).filter((one) => one.account === null)).toHaveLength(1);
  expect(await waiting()).toBe(1);
});

describe("file waiting edits by account, part 4", () => {
  const none = { pending: 0, conflicted: 0, rejected: 0 };
  const facts = (older: number | undefined, counts = none) => ({ reachability: "online" as const, counts, durable: true, ready: true, ...(older === undefined ? {} : { older }) });

  test("file waiting edits by account 20", () => {
    expect(syncSegments(facts(1)).map((one) => one.text)).toEqual(["1 older edit to check"]);
    expect(syncSegments(facts(3)).map((one) => one.text)).toEqual(["3 older edits to check"]);
    expect(syncSegments(facts(0))).toEqual([]);
    expect(syncSegments(facts(undefined))).toEqual([]);
  });

  test("file waiting edits by account 21", () => {
    expect(compactSync(facts(2), null)?.text).toBe("2 older edits to check");
    expect(compactSync(facts(2, { ...none, pending: 1 }), null)?.text).toBe("2 older edits to check");
    expect(compactSync(facts(2, { ...none, conflicted: 1 }), null)?.text).toBe("1 note needs you");
    expect(syncSheetSections(facts(2, { ...none, conflicted: 1 }), { queued: [], conflicted: [] }, null).map((one) => one.id)).toEqual(["stuck", "older"]);
  });

  test("file waiting edits by account 22", () => {
    expect(noteSays({ sync: facts(2), save: null, canEdit: true, readOnly: false, owner: null, wide: false })).toBeNull();
  });

  test("file waiting edits by account 22b: an unchecked list is not shown as empty", () => {
    const unchecked = { ...facts(0), olderUnchecked: true };
    expect(syncSegments(unchecked).map((one) => one.text)).toEqual(["Couldn't check older edits"]);
    expect(compactSync(unchecked, null)?.text).toBe("Couldn't check older edits");
    expect(syncSheetSections(unchecked, { queued: [], conflicted: [] }, null).map((one) => one.id)).toEqual(["older"]);
  });
});

describe("file waiting edits by account, part 5", () => {
  let root: Root;
  let view: OlderEditsView;
  let sent: (string | null)[];
  let lost: number;
  const tick = () => act(async () => { for (let at = 0; at < 30; at += 1) await Promise.resolve(); await new Promise((done) => setTimeout(done, 5)); });
  const at = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const press = async (id: string) => { act(() => at(id)!.click()); await tick(); };

  async function mount(asks = io(), timeoutMs?: number) {
    sent = [];
    lost = 0;
    const host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    const onSent = (path: string | null) => void sent.push(path);
    const onLost = () => void (lost += 1);
    function Host() {
      view = useOlderEditsState({ io: asks, online: true, onSent, onLost, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
      return createElement(ThemeProvider, null, createElement(OlderEditPage, { older: view, compact: false }));
    }
    act(() => root.render(createElement(Host)));
    await tick();
  }
  const wait = async (ms: number) => { await act(async () => { await new Promise((done) => setTimeout(done, ms)); }); await tick(); };
  const open = async () => { act(() => view.openEdit(view.rows[0]!.edit.id)); await tick(); };

  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = "";
  });

  test("file waiting edits by account 23", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    await mount();
    await open();
    expect(at("older-edit-waiting")!.textContent).toBe("Words");
    expect(at("older-edit-now")!.textContent).toBe("Now");
    expect(at("older-edit-discard")!.textContent).toBe("Discard");
    expect(at("older-edit-send")!.textContent).toBe("Send as me");
    expect(at("older-edit-page")!.textContent).toContain("Someone else who used this device may have written it. If you send it, it's saved under your name.");
    act(() => { view.pressSend(); view.pressSend(); });
    expect(at("older-edit-send")!.textContent).toBe("Sending…");
    expect(at("older-edit-says")!.textContent).toBe("Sending…");
    await tick();
    expect(asked).toEqual(["write Projects/plan.md v1"]);
    expect(sent).toEqual(["Projects/plan.md"]);
    expect(view.rows).toEqual([]);
    expect(at("older-edit-page")).toBeNull();
  });

  test("file waiting edits by account 24", async () => {
    await queue(write("Projects/plan.md", "Words", "v0"));
    await mount();
    await open();
    await press("older-edit-send");
    expect(at("older-edit-question")!.textContent).toContain("Replace what's in 'plan' now?");
    expect(at("older-edit-question")!.textContent).toContain("Sending replaces it with the waiting words, under your name.");
    expect(at("older-edit-question")!.textContent).toContain("Replace note");
    expect(at("older-edit-page")!.textContent).toContain("The note has changed since this was written.");
    expect(asked).toEqual([]);
    notes["Projects/plan.md"] = { text: "Newest", etag: "v2" };
    await press("older-edit-confirm");
    expect(asked).toEqual([]);
    expect(at("older-edit-now")!.textContent).toBe("Newest");
    expect(at("older-edit-question")).not.toBeNull();
    await press("older-edit-confirm");
    expect(asked).toEqual(["write Projects/plan.md v2"]);
  });

  test("file waiting edits by account 25", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    await mount();
    await open();
    await press("older-edit-discard");
    expect(at("older-edit-question")!.textContent).toContain("Discard this edit to 'plan'?");
    expect(at("older-edit-question")!.textContent).toContain("Someone else may have written it.");
    expect(at("older-edit-question")!.textContent).toContain("Discard edit");
    expect(document.activeElement).toBe(at("older-edit-cancel"));
    await press("older-edit-cancel");
    expect(await waiting()).toBe(1);
    await press("older-edit-discard");
    await press("older-edit-confirm");
    expect(await waiting()).toBe(0);
    expect(asked).toEqual([]);
  });

  test("file waiting edits by account 26", async () => {
    await queue(trash("Projects/plan.md", "v1"));
    await mount();
    await open();
    expect(at("older-edit-discard")!.textContent).toBe("Keep note");
    expect(at("older-edit-send")!.textContent).toBe("Delete as me");
    expect(at("older-edit-page")!.textContent).toContain("This delete was waiting before an update. Someone else who used this device may have asked for it. If you send it, the note goes to the trash under your name.");
    await press("older-edit-discard");
    expect(await waiting()).toBe(0);
    act(() => root.unmount());
    await queue(trashFolder("Projects"));
    await mount();
    await open();
    expect(at("older-edit-page")!.textContent).toContain("the folder and everything in it goes to the trash under your name.");
    await press("older-edit-send");
    expect(at("older-edit-question")!.textContent).toContain("Delete the folder 'Projects' now?");
    expect(at("older-edit-question")!.textContent).toContain("Everything in it now goes to the trash under your name, including anything added since.");
    expect(asked).toEqual([]);
  });

  test("file waiting edits by account 27", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    await mount();
    await open();
    down = true;
    await press("older-edit-send");
    expect(at("older-edit-says")!.textContent).toBe("Couldn't send this. It's still waiting on this device.");
    expect(at("older-edit-send")!.textContent).toBe("Try again");
    expect(await waiting()).toBe(1);
  });

  test("file waiting edits by account 28", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    await mount();
    await open();
    notes = {};
    await press("older-edit-send");
    expect(document.body.textContent).not.toContain("Words");
    expect(lost).toBe(1);
    expect(view.lost).toBe(true);
    expect(view.rows).toEqual([]);
    expect(await waiting()).toBe(1);
  });

  test("file waiting edits by account 29: a stalled send ends and frees the page", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    await mount(io({ sendWrite: () => new Promise<never>(() => {}) }), 150);
    await open();
    act(() => at("older-edit-send")!.click());
    expect(view.busy).toBe("sending");
    await wait(220);
    expect(view.busy).toBeNull();
    expect(view.failed).toBe("send");
    expect(view.open).not.toBeNull();
    expect(at("older-edit-says")!.textContent).toBe("Couldn't send this. It's still waiting on this device.");
    expect(at("older-edit-send")!.textContent).toBe("Try again");
    expect(at("older-edit-back")!.getAttribute("aria-disabled")).not.toBe("true");
    expect(sent).toEqual([]);
    expect(await waiting()).toBe(1);
  });

  test("file waiting edits by account 30: a stalled discard ends with a message", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    const base = io();
    let stall = false;
    const asks: OlderEditsIO = { ...base, readNote: (path) => (stall ? new Promise<never>(() => {}) : base.readNote(path)) };
    await mount(asks, 150);
    await open();
    stall = true;
    await press("older-edit-discard");
    await press("older-edit-confirm");
    expect(view.busy).toBe("discarding");
    await wait(220);
    expect(view.busy).toBeNull();
    expect(view.failed).toBe("discard");
    expect(at("older-edit-says")!.textContent).toBe("Couldn't discard this. It's still waiting on this device.");
    expect(at("older-edit-send")!.textContent).toBe("Send as me");
    expect(await waiting()).toBe(1);
  });

  test("file waiting edits by account 31: a failed check says unchecked instead of empty", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    const base = io();
    await mount({ ...base, readNote: async () => { throw new TypeError("Network request failed"); } });
    await wait(10);
    expect(view.rows).toEqual([]);
    expect(view.unchecked).toBe(true);
    notes["Projects/plan.md"] = { text: "Now", etag: "v1" };
  });

  test("file waiting edits by account 32: the batch read covers every edit once", async () => {
    await queue(write("Projects/a.md", "A", "v1", write("Projects/b.md", "B", "v1")));
    notes["Projects/a.md"] = { text: "Now", etag: "v1" };
    notes["Projects/b.md"] = { text: "Now", etag: "v1" };
    const asked: string[][] = [];
    const result = await checkOlderEditsWithStatus(io({
      readNotes: async (paths) => {
        asked.push([...paths]);
        return paths.map((path) => ({ path, outcome: "read" as const, note: { path, ...notes[path]!, readOnly: false, encrypted: false } }));
      },
      readNote: async () => { throw new Error("should not read one at a time"); },
    }));
    expect(result.incomplete).toBe(false);
    expect(result.rows).toHaveLength(2);
    expect(asked).toHaveLength(1);
    expect([...asked[0]!].sort()).toEqual(["Projects/a.md", "Projects/b.md"]);
  });

  test("file waiting edits by account 33: a failed cleanup is not reported as sent", async () => {
    await queue(write("Projects/plan.md", "Words", "v1"));
    const seen = await first();
    const base = openStore();
    const device = base.filed?.device ?? base;
    const brokenDevice = {
      ...device,
      set: async () => { throw new Error("quota"); },
      remove: async () => { throw new Error("quota"); },
    };
    const store = base.filed === undefined ? brokenDevice : { ...base, filed: { ...base.filed, device: brokenDevice } };
    expect(await sendOlderEdit(io({ store }), seen)).toEqual({ kind: "failed" });
    expect(await waiting()).toBe(1);
  });
});

describe("older edit wrappers", () => {
  test("afterPushedPage waits for the pushed page's own popstate and runs once", async () => {
    const seen: string[] = [];
    try {
      window.history.replaceState({}, "");
      afterPushedPage(() => seen.push("direct"));
      expect(seen).toEqual(["direct"]);
      window.history.replaceState({ phonePage: "pushed-page-1" }, "");
      afterPushedPage(() => seen.push("deferred"));
      afterPushedPage(() => seen.push("late-listener"));
      expect(seen).toEqual(["direct"]);
      window.dispatchEvent(new Event("popstate"));
      await new Promise((done) => setTimeout(done, 5));
      expect(seen).toEqual(["direct", "deferred", "late-listener"]);
    } finally {
      window.history.replaceState({}, "");
    }
  });

  test("OlderEditRows draws a folder icon for a folder edit and a file icon for a note edit", async () => {
    await queue(trashFolder("Projects"));
    const folderRows = await checkOlderEdits(io());
    const empty = { open: null, busy: null, failed: null, asking: null, lost: false, unchecked: false, openEdit: () => {}, close: () => {}, pressSend: () => {}, pressDiscard: () => {}, confirm: () => {}, cancel: () => {}, forgetLost: () => {}, retry: () => {} };
    const host = document.body.appendChild(document.createElement("div"));
    const drawn = createRoot(host);
    act(() => drawn.render(createElement(ThemeProvider, null, createElement(OlderEditRows, { older: { ...empty, rows: folderRows } as OlderEditsView, onOpened: () => {} }))));
    expect(host.querySelector('[data-testid="older-row-change:ft-Projects"] [data-icon="folder"]')).not.toBeNull();
    act(() => drawn.unmount());
    host.remove();
    await queue(write("Projects/plan.md", "Words", "v1"));
    const fileRows = await checkOlderEdits(io());
    const host2 = document.body.appendChild(document.createElement("div"));
    const drawn2 = createRoot(host2);
    act(() => drawn2.render(createElement(ThemeProvider, null, createElement(OlderEditRows, { older: { ...empty, rows: fileRows } as OlderEditsView, onOpened: () => {} }))));
    expect(host2.querySelector('[data-testid="older-row-text:Projects/plan.md:0"] [data-icon="file"]')).not.toBeNull();
    act(() => drawn2.unmount());
    host2.remove();
  });
});
