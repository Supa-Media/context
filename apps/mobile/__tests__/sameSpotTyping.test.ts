/**
 * Two people add words at the same spot of a note while sync is refused for
 * one of them (QA, SUPA-368). Each one's words must come back whole. The
 * note's real sync code runs here against the server's real merge code, since
 * where words land beside each other is decided by both.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import * as Y from "yjs";
import { commitUpdate, readDocument, replaceText } from "../../../packages/collaboration/src/index.js";
import { DurableCollaborationController } from "../features/console/collaboration/durable";
import { applyTextDiff } from "../features/console/collaboration/textEdits";
import { UnseenWords } from "../features/console/collaboration/unseenWords";
import { fromBase64, toBase64 } from "../features/console/presence/sharedDoc";

const PATH = "a.md";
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

async function noteWith(base: string) {
  const server = bucket() as any;
  await server.put(PATH, base);
  const first = await readDocument(server, PATH);
  const device = new Map<string, string>();
  let refusal: Refusal = "none";
  let shown = base;
  let controller: DurableCollaborationController;
  const answer = async (request: any) => {
    await new Promise((done) => setTimeout(done, 60));
    if (refusal === "503") throw new Error("503");
    const reply = request.replacement !== undefined
      ? await replaceText(server, PATH, { expectedEtag: request.replacement.expectedEtag, text: request.replacement.text })
      : request.update !== undefined
        ? await commitUpdate(server, PATH, { documentId: request.documentId, update: request.update })
        : await readDocument(server, PATH);
    if (refusal === "answers lost") throw new TypeError("Failed to fetch");
    return { applied: true, pendingDependencies: false, ...reply };
  };
  const open = async () => {
    controller = new DurableCollaborationController({
      workspaceId: "w", path: PATH, scope: { userId: "u", accountId: "u" }, initialText: base,
      base: () => ({ text: base, etag: first.etag }), draftWaitMs: 0, online: () => true, canWrite: () => true,
      transport: {
        mint: async () => { if (refusal === "limit") throw new Error("429"); return "t"; },
        request: async (_token: string, request: unknown) => answer(request),
      },
      store: {
        get: async (key: string) => device.get(key) ?? null,
        set: async (key: string, value: string) => { device.set(key, value); },
        remove: async (key: string) => { device.delete(key); },
      },
      onText: (text: string) => { shown = text; }, onState: (state: { text: string }) => { shown = state.text; },
    } as any);
    void controller.start();
    await wait(100);
  };
  return {
    open,
    refuse: (how: Refusal) => { refusal = how; },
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
    /** Somebody else's words, saved from an editor of their own. */
    peer: async (change: (text: Y.Text) => void) => {
      const now = await readDocument(server, PATH);
      const doc = new Y.Doc();
      Y.applyUpdate(doc, fromBase64(now.update));
      const seen = Y.encodeStateVector(doc);
      change(doc.getText("note"));
      await commitUpdate(server, PATH, { documentId: now.documentId, update: toBase64(Y.encodeStateAsUpdate(doc, seen)) });
    },
    sync: () => controller.repairForHook(),
    settle: async () => { await wait(70_000); controller.stop(); return { saved: (await readDocument(server, PATH)).text as string, shown }; },
  };
}

const wait = async (ms: number) => { for (let at = 0; at < ms; at += 10) await jest.advanceTimersByTimeAsync(Math.min(10, ms - at)); };
beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

const HEAD = "# T\n\nSome text here.";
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
  return new UnseenWords().answered({ baseline: base, sent, answer: shared.toString(), now, shared });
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
  expect(new UnseenWords().answered({ baseline: "a ", sent: "a FIRST ", answer: "a IRST ", now: "a FIRST more", shared })).toBe("a IRST more");
});
