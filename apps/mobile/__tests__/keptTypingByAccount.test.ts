/**
 * @jest-environment jsdom
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the stand-in server and requests are loose on purpose */
/**
 * Words kept in a note's sync record come back when the note reopens
 * (SUPA-368), and only to the account that typed them (SUPA-419). The real
 * store, lookup and note controller run here, with made-up accounts and text.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import * as Y from "yjs";

jest.mock("../features/offline/mirrorStore", () => ({ openMirrorStore: async () => null, mirrorSupported: () => false }));

import { DurableCollaborationController, type DurableControllerOptions } from "../features/console/collaboration/durable";
import { mintFor } from "../features/console/collaboration/mintFor";
import { isRetryable, isRevoked, isSyncRefused, isTurnedDown, isUnavailable } from "../features/console/collaboration/refusals";
import { noteAnswered } from "../features/console/collaboration/replacedNote";
import { currentAccount, OtherAccountError, setCurrentAccount } from "../features/offline/account";
import { filedKey } from "../features/offline/filed";
import { putDraft } from "../features/offline/cache";
import { scopedKeyFor } from "../features/offline/keys";
import type { KeyValueStore } from "../features/offline/memory";
import { buildOfflineNotesApi } from "../features/offline/offlineNotes/api";
import { emptyOutbox } from "../features/offline/outbox";
import { openStore } from "../features/offline/store";

const TEAM = "wShared", PATH = "projects/plan.md", BASE = "# Plan\n\n", ETAG = "c2.doc-1.r1";
const KEY = scopedKeyFor("collaboration", "team", TEAM, PATH);
const as = (account: string | null) => setCurrentAccount(account);
const before = currentAccount();
const held = (account: string | null, key = KEY) => localStorage.getItem(filedKey(account, key));
const draft = (words: string, documentId = "doc-1") => JSON.stringify({
  version: 1, documentId, etag: `c2.${documentId}.r1`, snapshot: "", pending: [],
  recovery: { baseline: BASE, desired: `${BASE}${words}`, baseEtag: `c2.${documentId}.r1`, offline: true },
});

const lookup = (store: KeyValueStore = openStore()) => buildOfflineNotesApi({
  workspaceId: TEAM, scope: "team", store, ready: true, reachability: "online", outbox: emptyOutbox(TEAM), lastDrain: null,
  mine: () => true, commit: () => {}, drain: () => {}, rememberSent: () => {}, undoTo: () => () => false,
  epochRef: { current: 0 }, outboxRef: { current: emptyOutbox(TEAM) }, draining: { current: false }, draftPending: { current: null }, draftTimer: { current: null },
});

type State = Parameters<DurableControllerOptions["onState"]>[0];
let running: DurableCollaborationController[] = [];
let requests: { as: string | null; body: any }[] = [];
let refused = true;
/** The note's own sync code, opened as whoever is signed in. */
async function openNote(store: KeyValueStore = openStore()) {
  const states: State[] = [];
  const texts: string[] = [];
  const controller = new DurableCollaborationController({
    workspaceId: TEAM, path: PATH, scope: "team", initialText: BASE, base: () => ({ text: BASE, etag: ETAG }), draftWaitMs: 0,
    online: () => true, store,
    transport: {
      mint: async () => "token",
      request: async (_token: string, body: any) => {
        requests.push({ as: currentAccount(), body });
        if (refused) throw new Error("503");
        const doc = new Y.Doc();
        doc.getText("note").insert(0, body.replacement?.text ?? BASE);
        return { documentId: "doc-1", update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64"), text: doc.getText("note").toString(), etag: "c2.doc-1.r2", applied: true };
      },
    },
    onText: (text: string) => void texts.push(text), onState: (state: State) => void states.push(state),
  } as any);
  running.push(controller);
  void controller.start();
  await tick(50);
  return { controller, states, texts };
}
const tick = (ms: number) => new Promise((done) => setTimeout(done, ms));
const stop = async () => { for (const one of running) { one.stop(); await one.settled(); } running = []; };
/** Words typed as `account` while sync is refused, and the note closed. */
async function leaves(account: string, words: string) {
  as(account);
  const { controller } = await openNote();
  controller.changeForHook(`${BASE}${words}`);
  await tick(100);
  await stop();
}

beforeEach(() => { localStorage.clear(); requests = []; refused = true; });
afterEach(async () => { await stop(); as(before); });

test("each account's waiting words come back to it alone, both ways round", async () => {
  await leaves("ana", "Ana words");
  as("bo");
  expect(await lookup().keptTyping(PATH)).toBeNull();
  await leaves("bo", "Bo words");
  for (const [account, words] of [["ana", "Ana words"], ["bo", "Bo words"], ["ana", "Ana words"]] as const) {
    as(account);
    expect((await lookup().keptTyping(PATH))?.text).toBe(`${BASE}${words}`);
    const { states, texts } = await openNote();
    expect(states.at(-1)?.text ?? texts.at(-1)).toBe(`${BASE}${words}`);
    await stop();
  }
});

test("words under the old key, or filed under nobody, are shown to nobody and sent by no opening", async () => {
  localStorage.setItem(KEY, draft("Old key words"));
  localStorage.setItem(filedKey(null, KEY), draft("Nobody's words"));
  const left = [localStorage.getItem(KEY), held(null)];
  refused = false;
  for (const account of ["ana", null]) {
    as(account);
    expect(await lookup().keptTyping(PATH)).toBeNull();
  }
  as("ana");
  const { states, texts } = await openNote();
  await tick(100);
  expect(JSON.stringify([requests, states, texts])).not.toMatch(/Old key words|Nobody's words/);
  expect([localStorage.getItem(KEY), held(null)]).toEqual(left);
});

test("another account signing in during the lookup gets nothing, and nor does a page still holding the first one's store", async () => {
  await leaves("ana", "Ana words");
  const store = openStore();
  const during: KeyValueStore = { ...store, get: async (key) => { const value = await store.get(key); as("bo"); return value; } };
  expect(await lookup(during).keptTyping(PATH)).toBeNull();
  expect(currentAccount()).toBe("bo");
  expect(await lookup(store).keptTyping(PATH)).toBeNull();
  as("ana");
  expect((await lookup(store).keptTyping(PATH))?.text).toBe(`${BASE}Ana words`);
});

/** A store opened while `account` was signed in, held by a page that is still up after a switch. */
function openStoreOf(account: string): KeyValueStore {
  const now = currentAccount();
  as(account);
  const store = openStore();
  void store.filed!.account();
  as(now);
  return store;
}

test("with another account signed in, nothing is sent, it is no kind of refusal, and the words stay", async () => {
  as("ana");
  const { controller, states } = await openNote();
  controller.changeForHook(`${BASE}Ana words`);
  await tick(100);
  const kept = held("ana");
  as("bo"); refused = false; requests = [];
  const error = await mintFor(openStoreOf("ana"), { mint: async () => "token" } as never).catch((one: unknown) => one);
  expect(error).toBeInstanceOf(OtherAccountError);
  for (const is of [isRevoked, isTurnedDown, isSyncRefused, isUnavailable, isRetryable]) expect(is(error)).toBe(false);
  controller.repairForHook();
  await tick(200);
  expect(requests).toEqual([]);
  expect(states.at(-1)?.status).not.toBe("revoked");
  expect(kept).toContain("Ana words");
  expect(held("ana")).toContain("Ana words");
  expect(held("bo")).toBeNull();
});

const ANOTHER = { text: "# Another note\n", etag: "c2.doc-2.r1" };
test("one account's read of another note at the path never moves another account's words", async () => {
  for (const account of ["ana", "bo"]) localStorage.setItem(filedKey(account, KEY), draft(`${account} words`));
  const bos = held("bo");
  const anas = openStoreOf("ana");
  // A page still holding Ana's store reads as Bo.
  as("bo");
  const anasRecord = held("ana");
  await noteAnswered(anas, KEY, ANOTHER);
  await lookup(anas).noteAnswered(PATH, ANOTHER);
  expect([held("ana"), held("bo")]).toEqual([anasRecord, bos]);
  // Bo signs in while Ana's record is being read.
  as("ana");
  await noteAnswered({ ...anas, get: async (key) => { const value = await anas.get(key); as("bo"); return value; } }, KEY, ANOTHER);
  expect([held("ana"), held("bo")]).toEqual([anasRecord, bos]);
  // Ana's own read sets hers aside, and only hers.
  as("ana");
  await noteAnswered(anas, KEY, ANOTHER);
  expect(held("ana", `${KEY}::superseded::doc-1`)).toBe(anasRecord);
  expect(JSON.parse(held("ana")!).documentId).toBe("doc-2");
  expect(held("bo")).toBe(bos);
  expect(Object.keys(localStorage).filter((key) => key.includes("::superseded::"))).toHaveLength(1);
});

test("a note one account left open is not moved by another account's read", async () => {
  as("ana");
  const { controller, texts } = await openNote();
  controller.changeForHook(`${BASE}Ana words`);
  await tick(100);
  const anasRecord = held("ana");
  as("bo");
  await noteAnswered(openStore(), KEY, ANOTHER);
  await tick(50);
  expect(held("ana")).toBe(anasRecord);
  expect(texts).not.toContain(ANOTHER.text);
  expect(Object.keys(localStorage).filter((key) => key.includes("::superseded::"))).toEqual([]);
});

test("a change of account during a draft lookup returns no words from the prior account", async () => {
  as("ana");
  const store = openStore();
  const notes = lookup(store);
  await putDraft(store, TEAM, { path: PATH, text: "Ana's draft", baseEtag: ETAG, savedAt: 1 });
  const read = store.get.bind(store);
  jest.spyOn(store, "get").mockImplementation(async (key) => {
    const value = await read(key);
    if (key === KEY) as("bo");
    return value;
  });
  expect(await notes.draftFor(PATH, { text: BASE, etag: ETAG })).toBeNull();
  expect(currentAccount()).toBe("bo");
});

test("a newer draft flushed during handover survives the old record", async () => {
  as("ana");
  const store = openStore();
  const notes = lookup(store);
  await putDraft(store, TEAM, { path: PATH, text: BASE + "first", baseEtag: ETAG, savedAt: 1 });
  await store.set(KEY, draft("first"));
  const read = store.get.bind(store);
  jest.spyOn(store, "get").mockImplementation(async (key) => {
    const value = await read(key);
    if (key === KEY) {
      await putDraft(store, TEAM, { path: PATH, text: BASE + "first second", baseEtag: ETAG, savedAt: 2 });
    }
    return value;
  });
  await notes.handOverDraft(PATH);
  expect((await notes.savedDraft(PATH))?.text).toBe(BASE + "first second");
});

test("a failed handover write leaves unique words for the normal draft flush", async () => {
  as("ana");
  jest.useFakeTimers();
  try {
    const store = openStore();
    const notes = lookup(store);
    await store.set(KEY, draft("first"));
    const text = BASE + "first second";
    notes.rememberDraft({ path: PATH, text, baseEtag: ETAG, savedAt: 1 });
    jest.spyOn(store, "set").mockRejectedValueOnce(new Error("temporarily full"));
    await notes.handOverDraft(PATH, BASE + "first");
    await jest.advanceTimersByTimeAsync(5000);
    expect((await notes.savedDraft(PATH))?.text).toBe(text);
  } finally {
    jest.useRealTimers();
  }
});
