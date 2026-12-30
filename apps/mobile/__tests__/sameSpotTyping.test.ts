/**
 * Two people add words at the same spot of a note while sync is refused for
 * one of them (QA, SUPA-368). Each one's words must come back whole. The
 * note's real sync code runs here against the server's real merge code, since
 * where words land beside each other is decided by both.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import * as Y from "yjs";
import { commitUpdate, readDocument, replaceText } from "../../../packages/collaboration/src/index.js";
import { DurableCollaborationController, type CollaborationTransport, type DurableControllerOptions } from "../features/console/collaboration/durable";
import { applyTextDiff } from "../features/console/collaboration/textEdits";
import { UnseenWords } from "../features/console/collaboration/unseenWords";
import { fromBase64, toBase64 } from "../features/console/presence/sharedDoc";

const PATH = "a.md";
const realImmediate = setImmediate;
type SyncRequest = Parameters<CollaborationTransport["request"]>[1];
type Refusal = "503" | "limit" | "answers lost" | "none";

/** The server's storage: the few calls its merge code makes. */
function bucket() {
  const objects = new Map<string, { etag: string; text: string }>();
  let sequence = 0;
  return {
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    async get(key: string) {
      const held = objects.get(key);
      return held === undefined ? null : { etag: held.etag, text: async () => held.text };
    },
    async put(key: string, value: string | Uint8Array, options: { onlyIf?: { etagMatches?: string; absent?: boolean } } = {}) {
      const held = objects.get(key);
      const { etagMatches, absent } = options.onlyIf ?? {};
      if ((etagMatches !== undefined && held?.etag !== etagMatches) || (absent === true && held !== undefined)) return null;
      const etag = `e${(sequence += 1)}`;
      objects.set(key, { etag, text: typeof value === "string" ? value : new TextDecoder().decode(value) });
      return { etag };
    },
    async delete(key: string) { objects.delete(key); },
  };
}

/** A note, and what `writer` had already put in it before this person opened it. */
async function noteWith(start: string, writer?: Y.Doc, begin?: (text: Y.Text) => void, legacyDraft?: { baseline: string; desired: string; baseEtag?: string | null }) {
  const server = bucket() as ReturnType<typeof bucket> & Parameters<typeof readDocument>[0];
  await server.put(PATH, start);
  const write = async (own: Y.Doc, change: (text: Y.Text) => void) => {
    const now = await readDocument(server, PATH);
    Y.applyUpdate(own, fromBase64(now.update));
    const seen = Y.encodeStateVector(own);
    change(own.getText("note"));
    await commitUpdate(server, PATH, { documentId: now.documentId, update: toBase64(Y.encodeStateAsUpdate(own, seen)) });
  };
  if (writer !== undefined && begin !== undefined) await write(writer, begin);
  const first = await readDocument(server, PATH);
  const base = first.text as string;
  const device = new Map<string, string>();
  let refusal: Refusal = "none";
  let connected = true;
  const requests: SyncRequest[] = [];
  let shown = base;
  let holdDraw = false;
  let pendingDraw = base;
  const draw = (text: string) => { pendingDraw = text; if (!holdDraw) shown = text; };
  let controller: DurableCollaborationController;
  const answer = async (request: SyncRequest) => {
    await new Promise((done) => setTimeout(done, 60));
    if (refusal === "503") throw new Error("503");
    const reply = request.replacement !== undefined
      ? await replaceText(server, PATH, { expectedEtag: request.replacement.expectedEtag, text: request.replacement.text })
      : request.update !== undefined
        ? await commitUpdate(server, PATH, { documentId: request.documentId!, update: request.update })
        : await readDocument(server, PATH);
    if (refusal === "answers lost") throw new TypeError("Failed to fetch");
    return { applied: true, pendingDependencies: false, ...reply };
  };
  const open = async () => {
    controller = new DurableCollaborationController({
      workspaceId: "w", path: PATH, scope: { userId: "u", accountId: "u" }, initialText: base,
      base: () => ({ text: base, etag: first.etag }), draftWaitMs: 0, online: () => connected, canWrite: () => true,
      legacyDraft,
      transport: {
        mint: async () => { if (refusal === "limit") throw new Error("429"); return "t"; },
        request: async (_token: string, request: SyncRequest) => { requests.push(request); return answer(request); },
      },
      store: {
        get: async (key: string) => device.get(key) ?? null,
        set: async (key: string, value: string) => { device.set(key, value); },
        remove: async (key: string) => { device.delete(key); },
      },
      onText: draw, onState: (state: { text: string }) => { draw(state.text); },
    } as unknown as DurableControllerOptions);
    void controller.start();
    await wait(100);
  };
  return {
    open,
    refuse: (how: Refusal) => { refusal = how; },
    connection: (value: boolean) => { connected = value; },
    requests,
    reload: async () => { controller.stop(); shown = base; await open(); },
    /** Types `words` after `after`, a letter every 40 ms; or puts them in at once. */
    type: async (after: string, words: string, pasted = false) => {
      let own = after;
      for (const part of pasted ? [words] : Array.from(words)) {
        const at = shown.indexOf(own) + own.length;
        expect(at).toBeGreaterThanOrEqual(own.length);
        shown = shown.slice(0, at) + part + shown.slice(at);
        controller.changeForHook(shown);
        own += part;
        await wait(40);
      }
    },
    /** Somebody else's words, saved from an editor of their own: `own` when they were in the note already. */
    peer: (change: (text: Y.Text) => void, own = new Y.Doc()) => write(own, change),
    shown: () => shown,
    holdDraw: (hold: boolean) => { holdDraw = hold; },
    pendingDraw: () => pendingDraw,
    sync: () => controller.repairForHook(),
    /** Until the server holds `text`: its hashing runs in real time, which a busy machine stretches past any set wait. */
    landed: async (text: string) => {
      for (let tries = 0; tries < 2_000 && (await readDocument(server, PATH)).text !== text; tries += 1) {
        await wait(10);
        await new Promise((done) => realImmediate(done));
      }
      expect((await readDocument(server, PATH)).text).toBe(text);
    },
    settle: async () => { await wait(70_000); controller.stop(); return { saved: (await readDocument(server, PATH)).text as string, shown }; },
  };
}

const wait = async (ms: number) => { for (let at = 0; at < ms; at += 10) await jest.advanceTimersByTimeAsync(Math.min(10, ms - at)); };
beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

const HEAD = "# T\n\nSome text here.";

test("offline-started replacement is marked unseen, while a legacy adopted draft is not", async () => {
  const note = await noteWith(HEAD);
  note.connection(false);
  await note.open();
  await note.type(HEAD, " same line", true);
  note.connection(true);
  note.sync();
  await wait(200);
  expect(note.requests.find((request) => request.replacement)?.replacement!.unseen).toBe(true);

  const legacy = await noteWith(HEAD, undefined, undefined, { baseline: HEAD, desired: `${HEAD} old draft`, baseEtag: "e1" });
  await legacy.open();
  await wait(200);
  expect(legacy.requests.find((request) => request.replacement)?.replacement!.unseen).toBeUndefined();
});

const PAIRS: [string, string][] = [
  [" Monday works for me.", " Can Ola bring chairs?"],
  [" Call Bob today.", " Call Ann today."],
  [" Call Bob", " Call Ann, then Call Bob's sister"],
  [" Yes", " Yes please"],
  ["\n- [ ] Call Bob today", "\n- [ ] Email Ann today"],
];
/** Either order is right; the note with both whole, and nothing else in it. */
const bothWhole = (head: string, mine: string, theirs: string, tail = "") => [head + mine + theirs + tail, head + theirs + mine + tail];

for (const refusal of ["503", "limit"] as const) for (const reload of [false, true]) for (const then of ["stopped", "typing on", "pasting"] as const) {
  test.each(PAIRS)(`${refusal}, ${reload ? "after a reload" : "note left open"}, ${then}: %j and %j are both kept whole`, async (mine, theirs) => {
    // Which of two at one spot goes first depends on ids drawn at random: both orders are tried.
    for (let round = 0; round < 4; round += 1) {
      const note = await noteWith(HEAD);
      note.refuse(refusal);
      await note.open();
      await note.type(HEAD, mine);
      await wait(800);
      await note.peer((text) => text.insert(HEAD.length, theirs));
      if (reload) await note.reload();
      note.refuse("none");
      note.sync();
      let all = mine;
      if (then !== "stopped") {
        await note.type(mine, "zqzqzqzqzqzq", then === "pasting");
        all += "zqzqzqzqzqzq";
      }
      const { saved, shown } = await note.settle();
      expect(bothWhole(HEAD, all, theirs)).toContain(saved);
      expect(shown).toBe(saved);
    }
  }, 30_000);
}

test.each([" a much longer pasted sentence", " Call another longer sentence", " a much longer sentence today."])("paste before sync redraw keeps both people's words: %j", async (paste) => {
  const note = await noteWith(HEAD);
  note.refuse("503");
  await note.open();
  await note.type(HEAD, " mine", true);
  await wait(800);
  await note.peer((text) => text.insert(HEAD.length, " Call Bob today."));
  note.holdDraw(true);
  note.refuse("none");
  note.sync();
  for (let tries = 0; tries < 2_000 && !note.pendingDraw().includes(" Call Bob today."); tries += 1) {
    await wait(10);
    await new Promise((done) => realImmediate(done));
  }
  expect(note.pendingDraw()).toContain(" Call Bob today.");
  expect(note.shown()).not.toContain(" Call Bob today.");
  await note.type(" mine", paste, true);
  note.holdDraw(false);
  const { saved, shown } = await note.settle();
  expect(saved).toContain(" Call Bob today.");
  expect(saved).toContain(paste);
  expect(shown).toBe(saved);
}, 30_000);

test.each(PAIRS)("%j is put in once when the server took it and its answer was lost, beside %j", async (mine, theirs) => {
  for (let round = 0; round < 4; round += 1) {
    const note = await noteWith(HEAD);
    note.refuse("answers lost");
    await note.open();
    await note.type(HEAD, mine);
    await wait(800);
    await note.peer((text) => text.insert(HEAD.length, theirs));
    note.refuse("none");
    const { saved } = await note.settle();
    expect(bothWhole(HEAD, mine, theirs)).toContain(saved);
  }
}, 30_000);

test.each(["stopped", "typing on", "after a reload"])("%s: somebody's next line, the same as the line below it, leaves this person's line whole and once", async (then) => {
  const [head, above, below] = ["# List\n\n", "- [ ] Print song sheets\n", "- [ ] Book the hall\n"];
  for (let round = 0; round < 4; round += 1) {
    const writer = new Y.Doc();
    const note = await noteWith(head + below, writer, (text) => text.insert(head.length, above));
    note.refuse("503");
    await note.open();
    let mine = "- [ ] Ask Tunde about parking on Friday";
    await note.type(head + above, `${mine}\n`);
    await wait(800);
    await note.peer((text) => text.insert((head + above).length, below), writer);
    if (then === "after a reload") await note.reload();
    note.refuse("none");
    note.sync();
    if (then === "typing on") { await note.type(mine, " at noon"); mine += " at noon"; }
    const { saved } = await note.settle();
    expect(bothWhole(head + above, `${mine}\n`, below, below)).toContain(saved);
  }
}, 30_000);

test("both list lines stay whole when they start alike and the other person also took the line above out", async () => {
  const [head, old] = ["# List\n\n", "- [ ] Ask Tunde about parking\n"];
  const [mine, theirs] = ["- [ ] Book the hall for Friday\n", "- [ ] Book the hall\n"];
  for (let round = 0; round < 8; round += 1) {
    const note = await noteWith(head + old);
    note.refuse("503");
    await note.open();
    await note.type(head + old, mine);
    await wait(800);
    await note.peer((text) => { text.insert(text.length, theirs); text.delete(head.length, old.length); });
    note.refuse("none");
    const { saved } = await note.settle();
    expect(bothWhole(head, mine, theirs)).toContain(saved);
  }
}, 30_000);

test("half a sentence taken for one the note already had is still put in when the other person was writing there before", async () => {
  const [mine, theirs] = [" Call Bob today.", " Call Ann today."];
  for (let round = 0; round < 4; round += 1) {
    const writer = new Y.Doc();
    const note = await noteWith("# T\n\n", writer, (text) => text.insert(text.length, "Some text here."));
    note.refuse("503");
    await note.open();
    await note.type(HEAD, mine);
    await wait(800);
    await note.peer((text) => text.insert(HEAD.length, theirs), writer);
    note.refuse("none");
    const { saved } = await note.settle();
    expect(bothWhole(HEAD, mine, theirs)).toContain(saved);
  }
}, 30_000);

test("a sentence typed in a note of 26,000 pieces is put in once", async () => {
  const note = await noteWith("", new Y.Doc(), (text) => { for (let i = 0; i < 26_000; i += 1) text.insert(0, "abc \n"[i % 5]!); });
  note.refuse("503");
  await note.open();
  const before = note.shown();
  const at = before.slice(0, 13_000);
  await note.type(at, "One sentence.", true);
  await wait(800);
  note.refuse("none");
  const { saved } = await note.settle();
  expect(saved === `${at}One sentence.${before.slice(13_000)}`).toBe(true);
}, 60_000);

test.each([["\nCall", "\nCall Ann"], [" Call Bob today.", " Call Ann today, or call Bob today. Thanks."]])("%j, saved with its answer lost, then taken out by somebody who adds %j, stays out", async (mine, theirs) => {
  for (let round = 0; round < 8; round += 1) {
    const note = await noteWith(HEAD);
    note.refuse("answers lost");
    await note.open();
    await note.type(HEAD, mine, true);
    await note.landed(HEAD + mine);
    await note.peer((text) => {
      // The two in either order: what is new can be put in before or after what goes.
      if (round % 2 === 0) { text.delete(HEAD.length, mine.length); text.insert(HEAD.length, theirs); }
      else { text.insert(HEAD.length + mine.length, theirs); text.delete(HEAD.length, mine.length); }
    });
    note.refuse("none");
    const { saved, shown } = await note.settle();
    expect(saved).toBe(HEAD + theirs);
    expect(shown).toBe(saved);
  }
}, 30_000);

test("words never put in are still put in where somebody typed and took out as many letters", async () => {
  for (let round = 0; round < 4; round += 1) {
    const note = await noteWith(HEAD);
    note.refuse("503");
    await note.open();
    await note.type(HEAD, " Call", true);
    await wait(800);
    await note.peer((text) => { text.insert(HEAD.length, " Clal"); text.delete(HEAD.length, 5); text.insert(HEAD.length, " Call Ann today."); });
    note.refuse("none");
    const { saved } = await note.settle();
    expect(bothWhole(HEAD, " Call", " Call Ann today.")).toContain(saved);
  }
}, 30_000);

test.each([11_000, 20_000, 200_000])("words never put in are put in after all with %i letters above, saved in one go", async (above) => {
  for (const tail of ["", "\n\nThe end.\n"]) {
    const head = "Some words, 😀 and more of them.\n".repeat(above / 32).slice(0, above) + ".";
    const note = await noteWith(head + tail);
    note.refuse("503");
    await note.open();
    await note.type(head, " Call", true);
    await wait(800);
    await note.peer((text) => text.insert(head.length, " Call Ann today."));
    note.refuse("none");
    const { saved } = await note.settle();
    expect(bothWhole(head, " Call", " Call Ann today.", tail).includes(saved)).toBe(true);
  }
}, 60_000);

/** What a page makes of the answer to `sent`, with `now` on screen, when somebody else made `change` to `base`. */
function answered(base: string, sent: string, now: string, change: (text: Y.Text) => void, landed = true): string {
  const start = new Y.Doc();
  start.getText("note").insert(0, base);
  const answer = new Y.Doc();
  for (const edit of [(text: Y.Text) => { if (landed) applyTextDiff(text, base, sent); }, change]) {
    const own = new Y.Doc();
    Y.applyUpdate(own, Y.encodeStateAsUpdate(start));
    edit(own.getText("note"));
    Y.applyUpdate(answer, Y.encodeStateAsUpdate(own));
  }
  const shared = answer.getText("note");
  return new UnseenWords().answered({ baseline: base, sent, answer: shared.toString(), now, shared }).all;
}

test("wherever two people add at one spot, and however much was sent, neither's words are cut", () => {
  const words = ["Monday works", "Call Mum", "Call Ola tonight", "Can Ola bring chairs?", "Yes please", "the the the", " and more", "\nCall Bob\n", "aaaa"];
  const wrong: string[] = [];
  for (const base of ["", "# Note\n\nbase\n", "Call me\nCall you\n"]) for (const at of new Set([0, Math.floor(base.length / 2), base.length])) {
    for (const mine of words) for (const theirs of words) for (const cut of new Set([1, 4, mine.length - 1, mine.length])) for (let round = 0; round < 3; round += 1) {
      const [head, tail] = [base.slice(0, at), base.slice(at)];
      // The very same words twice, a line each: whose blank line is whose can't be told, and no word depends on it.
      const plain = (text: string) => (mine === theirs ? text.replace(/\n+/g, "\n") : text);
      const got = answered(base, head + mine.slice(0, cut) + tail, head + mine + tail, (text) => text.insert(at, theirs));
      if (!bothWhole(head, mine, theirs, tail).map(plain).includes(plain(got))) wrong.push(JSON.stringify({ base, at, mine, theirs, cut, got }));
    }
  }
  expect(wrong.slice(0, 20)).toEqual([]);
});

test("a send the server took for one it already had is put in after all", () => {
  expect(bothWhole("a", " Call Bob", " Call Ann")).toContain(answered("a", "a Call", "a Call Bob", (text) => text.insert(1, " Call Ann"), false));
  expect(bothWhole("a", " Yes", " Yes please")).toContain(answered("a", "a Yes", "a Yes", (text) => text.insert(1, " Yes please"), false));
});

test("words somebody else then cut from are not put back", () => {
  const shared = new Y.Doc().getText("note");
  shared.insert(0, "a FIRST ");
  shared.delete(2, 1);
  expect(new UnseenWords().answered({ baseline: "a ", sent: "a FIRST ", answer: "a IRST ", now: "a FIRST more", shared }).all).toBe("a IRST more");
});

test("a search that gives up never says words are missing, and a send that went again for it never does twice", () => {
  // The pieces can be read in more ways than are tried, and "b" is only ever the start of one.
  const missing = (letters: number) => {
    const shared = new Y.Doc().getText("note");
    shared.insert(0, "bc");
    for (let i = 0; i < letters; i += 1) shared.insert(0, "a");
    const baseline = "a".repeat(letters / 2);
    return new UnseenWords().answered({ baseline, sent: `${baseline}b`, answer: shared.toString(), now: `${baseline}b`, shared }).missing;
  };
  expect([missing(10), missing(2_000)]).toEqual([true, false]);

  const twice = new Y.Doc().getText("note");
  twice.insert(0, "a Call Ann");
  const said = (again: boolean) => new UnseenWords().answered({ baseline: "a", sent: "a Call", answer: "a Call Ann", now: "a Call", shared: twice, again }).missing;
  expect([said(false), said(true)]).toEqual([true, false]);
});

test("a long send the server put in by whole lines is not called missing", () => {
  const base = new Y.Doc();
  base.getText("note").insert(0, "Some text here. And after.\n");
  const [baseline, sent] = [base.getText("note").toString(), `Some text here.${" one more word".repeat(90)} And after.\n`];
  // The line it was in goes, and comes back with the words in it (`textDiff.js`).
  const answer = new Y.Doc();
  Y.applyUpdate(answer, Y.encodeStateAsUpdate(base));
  const shared = answer.getText("note");
  shared.insert(baseline.length, sent);
  shared.delete(0, baseline.length);
  expect(new UnseenWords().answered({ baseline, sent, answer: shared.toString(), now: sent, shared })).toEqual({ all: sent, missing: false });
});
