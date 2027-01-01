/**
 * @jest-environment jsdom
 */
/** File waiting edits by account. */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION } from "@context/shared";
import * as Y from "yjs";
import { memoryMirrorStore, type MirrorStore } from "../features/offline/mirrorStoreCore";

let mockMirror: MirrorStore;
jest.mock("../features/offline/mirrorStore", () => ({ openMirrorStore: async () => mockMirror, mirrorSupported: () => true }));

import { accountJoined, setCurrentAccount, currentAccount, OtherAccountError } from "../features/offline/account";
import { getDraft, getOutbox, putDraft, putOutbox, sweep, waitingOnDevice } from "../features/offline/cache";
import { drainOtherContexts, workspacesWithQueues } from "../features/offline/drainAll";
import { currentEpoch, currentTypingEpoch } from "../features/offline/epoch";
import { filedKey, parseFiled, unfiledCounts } from "../features/offline/filed";
import {
  forgetContextCopies,
  forgetDepartedContexts,
  forgetLocalCopies,
  forgetSavedCopies,
  unsentOnDevice,
} from "../features/offline/forget";
import { keyFor, scopedKeyFor } from "../features/offline/keys";
import { keepMail, sendWaitingMail, waitingMail } from "../features/offline/mailOutbox";
import { putMirroredNotes, mirroredNote, readIndex } from "../features/offline/mirror";
import { filedAncestor, filedRoot, FILED_SCOPE } from "../features/offline/mirrorFiled";
import { neededEtags } from "../features/offline/mirrorHolds";
import { joinedMover, moveFiledWork } from "../features/offline/moveFiled";
import { devicePicture, keepPicture, pendingPictureCount } from "../features/offline/devicePictures";
import { buildOfflineNotesApi } from "../features/offline/offlineNotes/api";
import { emptyOutbox, enqueue, queueFolder, queueMove, queueRemoval, type Outbox } from "../features/offline/outbox";
import { openDeviceStore, openStore } from "../features/offline/store";
import { sendClosedNotes } from "../features/console/collaboration/closedNotes";
import { mintFor } from "../features/console/collaboration/mintFor";
import { collaborationOwnedPaths } from "../features/offline/collaborationOwnership";
import { MeetingsController } from "../features/meetings/controller";
import { loadMeetings, saveMeeting } from "../features/meetings/local";
import { fakeGateway } from "../features/meetings/fakeGateway";
import { fakeRecorder } from "../features/meetings/capture/fake";
import { memorySpool, setAudioSpool } from "../features/recordings/spool";
import { drainSpooledAudio, spooledAudioCounts } from "../features/recordings/spoolDrain";
import { fakeTranscriber, setTranscriber, setTranscriptionConsent } from "../features/recordings/transcriber";

const TEAM = "wShared";
const ANAS = "wAna";
const PNG = "data:image/png;base64,AAAA";
const LEAF = "paste-0123456789abcdef.png";
const as = (account: string | null) => setCurrentAccount(account);
const raw = () => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)!]));
const wordsOnDevice = (words: string) => Object.values(raw()).some((value) => value.includes(words));

const note = (path: string, text: string, etag: string, visibility: "team" | "private" = "team") => ({
  path, text, etag, visibility, inherited: visibility, exception: false, readOnly: false,
}) as never;

function anasQueue(workspaceId = TEAM): Outbox {
  let box = enqueue(emptyOutbox(workspaceId), { path: "projects/plan.md", text: "Ana edit", baseEtag: "v1", now: 1 });
  box = enqueue(box, { path: "private/new.md", text: "Ana new note", baseEtag: null, now: 2 });
  box = queueMove(box, { id: "m", path: "projects/old.md", to: "projects/renamed.md", etag: "o1", now: 3, coalesce: true } as never)!;
  box = queueRemoval(box, { id: "d", kind: "trash", path: "projects/gone.md", etag: "g1", now: 4, coalesce: true } as never)!.outbox;
  return queueFolder(box, { id: "f", path: "projects/fresh", now: 5 } as never)!;
}

let went: string[] = [];
const sent = (what: string) => void went.push(`${currentAccount()}: ${what}`);

const drain = () =>
  drainOtherContexts(openStore(), null, {
    write: async (_ws, write) => (sent(write.text), { kind: "written", etag: `${write.path}-2`, conflictCheck: "conditional" }),
    op: async (_ws, op) => (sent(op.kind), { kind: "done", etag: "x" }),
    now: () => 10,
    mine: () => true,
  });

const liveRecord = (words: string) => {
  const doc = new Y.Doc();
  doc.getText("note").insert(0, words);
  const update = Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
  return JSON.stringify({ version: 1, documentId: "d1", etag: "c2.d1.r1", snapshot: update, pending: [{ id: "1", update }] });
};
const liveKey = (path: string) => scopedKeyFor("collaboration", "team", TEAM, path);
const sendLive = () =>
  sendClosedNotes(openStore(), {
    transport: () => ({
      mint: async () => "token",
      request: async (_token: string, body: { update?: string }) => {
        sent(body.update === undefined ? "live read" : "live edit");
        const all = (JSON.parse(localStorage.getItem(filedKey("ana", liveKey("projects/live.md")))!) as { snapshot: string }).snapshot;
        return { documentId: "d1", update: body.update ?? "", text: "", etag: "c2.d1.r2", applied: true, snapshot: all } as never;
      },
    }) as never,
    mine: () => true,
    online: () => true,
    settleMs: 1500,
  });

const sendMail = () =>
  sendWaitingMail(() => ({
    find: async () => (sent("mail look"), []),
    send: async (mail) => (sent(mail.text), { ok: true, thread: "t_1", chat: "c" }),
  }));

/** The part of the note screens' queue that pictures go through. */
function pictures(epoch = currentEpoch()) {
  const store = openStore();
  const typing = currentTypingEpoch();
  return buildOfflineNotesApi({
    workspaceId: TEAM, scope: "team", store, ready: true, reachability: "online", outbox: emptyOutbox(TEAM), lastDrain: null,
    mine: () => epoch === currentEpoch(), typing: () => typing === currentTypingEpoch(), commit: () => {}, drain: () => {}, rememberSent: () => {}, undoTo: () => () => false,
    epochRef: { current: epoch }, outboxRef: { current: emptyOutbox(TEAM) }, draining: { current: false }, draftPending: { current: null }, draftTimer: { current: null },
  });
}
const sendPictures = () => pictures().sendPictures(async () => (sent("picture"), LEAF));

let spool: ReturnType<typeof memorySpool>;
const MEETING = `mtg_${"a".repeat(20)}`;
function controller() {
  const gateway = fakeGateway();
  const asked = new Proxy(gateway, {
    get: (target, name) => {
      const value = Reflect.get(target, name) as unknown;
      return typeof value === "function" ? (...args: unknown[]) => (sent(`meeting ${String(name)}`), (value as (...a: unknown[]) => unknown).apply(target, args)) : value;
    },
  });
  const meetings = new MeetingsController();
  const recorder = fakeRecorder();
  const open = () => meetings.configure({ workspaceId: TEAM, store: openStore(), gateway: asked, recorder, device: { platform: "web" }, persistDebounceMs: 0, syncThrottleMs: 0 } as never);
  return { meetings, open, recorder };
}
async function anasMeeting(): Promise<string> {
  const { meetings, open } = controller();
  meetings.setOffline(true);
  await open();
  const id = await meetings.start({ title: "Ana meeting" });
  meetings.setNotes(id, "Ana typed notes");
  await tick();
  await meetings.persistNow(id);
  spool.keep({ meetingId: id, index: 0, offsetMs: 0, durationMs: 1000 }, { kind: "bytes", bytes: Uint8Array.from([1]), mimeType: "audio/wav" }, currentTypingEpoch());
  meetings.leaveAccount({ keep: true });
  return id;
}
const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

async function anaLeavesWork(): Promise<{ meetingId: string }> {
  as("ana");
  const store = openStore();
  await putOutbox(store, anasQueue());
  await putDraft(store, TEAM, { path: "projects/draft.md", text: "Ana draft", baseEtag: "dv1", savedAt: 1 });
  await store.set(liveKey("projects/live.md"), liveRecord("Ana live words"));
  await keepMail(TEAM, "@ana", { chat: "x", thread: "t_1", topic: "Hi", text: "Ana mail" });
  expect(await pictures().queuePicture({ leaf: LEAF, src: PNG, contentType: "image/png" })).toBe(true);
  return { meetingId: await anasMeeting() };
}

beforeEach(() => {
  localStorage.clear();
  went = [];
  mockMirror = memoryMirrorStore();
  spool = memorySpool();
  setAudioSpool(spool);
  accountJoined("ana", "ana"); // Undoes the join an earlier test made.
  as(null);
});

const everySender = async () => {
  await drain();
  await sendLive();
  await sendMail();
  await sendPictures();
};

describe("group 1", () => {
  test("file waiting edits by account 1", async () => {
    await anaLeavesWork();
    await putOutbox(openStore(), { ...anasQueue(ANAS) });
    await forgetSavedCopies();

    as("bo");
    await everySender();
    const bo = controller();
    await bo.open();
    await bo.meetings.sync();
    await tick(20);
    expect(went).toEqual([]);
    expect(wordsOnDevice("Ana edit")).toBe(true);
    bo.meetings.leaveAccount({ keep: true });
    await forgetSavedCopies();

    as("ana");
    await everySender();
    await everySender();
    expect(went.every((one) => one.startsWith("ana: "))).toBe(true);
    const count = (what: string) => went.filter((one) => one === `ana: ${what}`).length;
    expect([count("Ana edit"), count("Ana new note"), count("move"), count("trash"), count("folder")]).toEqual([2, 2, 2, 2, 2]); // two workspaces
    expect([count("Ana mail"), count("picture"), count("live edit")]).toEqual([1, 1, 1]);
    // Its audio first: a meeting waits for its words.
    for (const chunk of spool.list()) spool.confirm(chunk);
    const ana = controller();
    await ana.open();
    await tick(20);
    await ana.meetings.sync();
    expect(went.some((one) => one.startsWith("ana: meeting"))).toBe(true);
    expect(ana.meetings.getSnapshot().records.map((record) => record.session.title)).toEqual(["Ana meeting"]);
  }, 20_000);

  test("file waiting edits by account 2", async () => {
    as("ana");
    await putOutbox(openStore(), anasQueue());
    await drainOtherContexts(openStore(), null, {
      write: async (_ws, write) => {
        sent(write.text);
        as("bo");
        return { kind: "rejected", code: "FILE_NOT_FOUND", message: "no" };
      },
      op: async (_ws, op) => (sent(op.kind), { kind: "done" }),
      now: () => 10,
      mine: () => true,
    });
    expect(went).toEqual(["ana: Ana edit"]);
    as("ana");
    const box = await getOutbox(openStore(), TEAM);
    expect(box.writes.map((write) => [write.state, write.attempts])).toEqual([["pending", 0], ["pending", 0]]);
    expect(box.ops).toHaveLength(3);
  });

  test("file waiting edits by account 3", async () => {
    await anaLeavesWork();
    as(null);
    await everySender();
    expect(went).toEqual([]);
  });

  test("file waiting edits by account 4", async () => {
    as("ana");
    await keepMail(TEAM, "@ana", { chat: "x", thread: "t_1", topic: "Hi", text: "Ana mail" });
    const store = undefined;
    await sendWaitingMail(() => ({ find: async () => (as("bo"), []), send: async (mail) => (sent(mail.text), { ok: true, thread: "t", chat: "c" }) }), { store });
    expect(went).toEqual([]);
    expect(await waitingMail(TEAM, "@ana")).toEqual([]);
    as("ana");
    expect((await waitingMail(TEAM, "@ana")).map((mail) => [mail.text, mail.tried])).toEqual([["Ana mail", null]]);
  });
});

describe("group 2", () => {
  test("file waiting edits by account 5", async () => {
    await anaLeavesWork();
    as("bo");
    const store = openStore();
    expect(await workspacesWithQueues(store)).toEqual([]);
    expect((await getOutbox(store, TEAM)).writes).toEqual([]);
    expect(await getDraft(store, TEAM, "projects/draft.md")).toBeNull();
    expect(await store.get(liveKey("projects/live.md"))).toBeNull();
    expect(await waitingMail(TEAM, "@ana")).toEqual([]);
    expect((await store.keys()).filter((key) => parseFiled(key) !== null)).toEqual([]);
    expect(await unsentOnDevice(null)).toEqual({ pending: 0, conflicted: 0, rejected: 0 });
    expect(await pictures().devicePicture(LEAF)).toBeNull();
    await putOutbox(store, emptyOutbox(TEAM));
    await store.remove(liveKey("projects/live.md"));
    await sweep(store, { now: Date.now() + 1e12 });
    as("ana");
    expect((await getOutbox(openStore(), TEAM)).writes).toHaveLength(2);
    expect(await openStore().get(liveKey("projects/live.md"))).not.toBeNull();
    expect(await pictures().devicePicture(LEAF)).toBe(PNG);
  });

  test("file waiting edits by account 6", async () => {
    const { meetingId } = await anaLeavesWork();
    const heard: string[] = [];
    setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
    const base = fakeTranscriber();
    setTranscriber({ ...base, transcribe: async (input) => (heard.push(`${currentAccount()} ${input.chunkId}`), { segments: [], refusedSegments: 0 }) });
    as("bo");
    const bo = controller();
    await bo.open();
    expect(bo.meetings.getSnapshot().records).toEqual([]);
    expect(bo.meetings.getSnapshot().live).toBeNull();
    expect(spooledAudioCounts()).toEqual({});
    await drainSpooledAudio({ owns: () => true, deliver: async () => {}, mine: () => true });
    expect(heard).toEqual([]);
    as("ana");
    expect(Object.keys(spooledAudioCounts())).toEqual([meetingId]);
    await drainSpooledAudio({ owns: () => true, deliver: async () => {}, mine: () => true });
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatch(/^ana /);
    setTranscriber(null as never);
  });

  test("file waiting edits by account 7", async () => {
    as("ana");
    const { meetings, open, recorder } = controller();
    await open();
    const id = await meetings.start({ title: "Ana live meeting" });
    meetings.setNotes(id, "last words before the change");
    as("bo");
    await open();
    expect(meetings.getSnapshot().records).toEqual([]);
    expect(recorder.calls).toContain("stop");
    await tick();
    expect((await loadMeetings(openStore(), TEAM)).records).toEqual([]);
    as("ana");
    const kept = (await loadMeetings(openStore(), TEAM)).records;
    expect(kept.map((record) => record.session.title)).toEqual(["Ana live meeting"]);
    expect(JSON.stringify(kept)).toContain("last words before the change");
  });
});

test("file waiting edits by account 8", async () => {
  as("ana");
  await openStore().set(liveKey("projects/plan.md"), liveRecord("Ana live"));
  as("bo");
  expect([...(await collaborationOwnedPaths(openStore(), TEAM))]).toEqual([]);
  await putOutbox(openStore(), enqueue(emptyOutbox(TEAM), { path: "projects/plan.md", text: "Bo edit", baseEtag: "v1", now: 1 }));
  await drain();
  expect(went).toEqual(["bo: Bo edit"]);
});

test("file waiting edits by account 9", async () => {
  as("ana");
  const store = openStore();
  const typing = currentTypingEpoch();
  await forgetSavedCopies();
  as("bo");
  expect(typing).toBe(currentTypingEpoch());
  await putOutbox(store, anasQueue());
  expect((await getOutbox(openStore(), TEAM)).writes).toEqual([]);
  as("ana");
  expect((await getOutbox(openStore(), TEAM)).writes).toHaveLength(2);
});

describe("group 3", () => {
  const anasMirror = async () => {
    await putMirroredNotes(mockMirror, currentEpoch(), "team", TEAM, [note("projects/plan.md", "the older version", "v1"), note("private/secret.md", "Ana saved copy", "s1", "private")], () => new Set(), 1);
  };

  test("file waiting edits by account 10", async () => {
    await anaLeavesWork();
    await anasMirror();
    const store = openStore();
    await store.set(scopedKeyFor("note", "team", TEAM, "a.md"), JSON.stringify({ value: note("a.md", "Ana cached", "1"), cachedAt: Date.now() }));
    await store.set(liveKey("projects/idle.md"), JSON.stringify({ version: 1, documentId: "d", etag: "e", snapshot: "Ana idle copy", pending: [] }));
    // Both are only in this tab's memory (`tabCopies.ts`).
    const inTab = async () => {
      const device = openDeviceStore();
      return (await Promise.all((await device.keys()).map((key) => device.get(key)))).join("\n");
    };
    expect(await inTab()).toMatch(/Ana cached[^]*Ana idle copy/);
    expect((await forgetSavedCopies()).verdict).toBe("cleared");
    expect(await inTab()).not.toMatch(/Ana cached|Ana idle copy/);
    expect(wordsOnDevice("Ana cached")).toBe(false);
    expect(wordsOnDevice("Ana idle copy")).toBe(false);
    expect(wordsOnDevice("Ana draft")).toBe(true);
    as("bo");
    expect(await readIndex(mockMirror, "team", TEAM)).toBeNull();
    expect(await mirroredNote(mockMirror, "private", TEAM, "private/secret.md")).toBeNull();
    expect(await filedAncestor(mockMirror, "bo", TEAM, "projects/plan.md", "v1")).toBeNull();
    expect(await pictures().ancestorFor("projects/plan.md", "v1")).toBeNull();
    as("ana");
    expect(await pictures().ancestorFor("projects/plan.md", "v1")).toEqual({ text: "the older version", etag: "v1" });
    expect(await pendingPictureCount(mockMirror, FILED_SCOPE, filedRoot("ana", TEAM))).toBe(1);
  });

  test("file waiting edits by account 11", async () => {
    const { meetingId } = await anaLeavesWork();
    await anasMirror();
    await forgetSavedCopies();
    for (const leave of [forgetLocalCopies, () => forgetContextCopies(TEAM)]) {
      as("bo");
      await putOutbox(openStore(), enqueue(emptyOutbox(TEAM), { path: "b.md", text: "Bo edit", baseEtag: null, now: 1 }));
      await pictures().queuePicture({ leaf: "paste-fedcba9876543210.png", src: PNG, contentType: "image/png" });
      expect((await leave()).verdict).toBe("cleared");
      expect(wordsOnDevice("Bo edit")).toBe(false);
      expect(await pendingPictureCount(mockMirror, FILED_SCOPE, filedRoot("bo", TEAM))).toBe(0);
      as("ana");
      expect(await waitingOnDevice(openStore(), null)).toEqual({ pending: 8, conflicted: 0, rejected: 0 });
      expect(await pictures().devicePicture(LEAF)).toBe(PNG);
      expect((await loadMeetings(openStore(), TEAM)).records.map((record) => record.session.id)).toEqual([meetingId]);
      expect(Object.keys(spooledAudioCounts())).toEqual([meetingId]);
    }
    expect((await forgetLocalCopies()).verdict).toBe("cleared");
    expect(Object.keys(raw()).filter((key) => parseFiled(key) !== null)).toEqual([]);
    expect(spool.held.size).toBe(0);
    expect(await mockMirror.roots()).toEqual([]);
  });

  test("file waiting edits by account 12", async () => {
    await anaLeavesWork();
    await anasMirror();
    as("bo");
    await forgetDepartedContexts(["wBo"]);
    expect(await readIndex(mockMirror, "team", TEAM)).toBeNull();
    as("ana");
    expect(await pictures().devicePicture(LEAF)).toBe(PNG);
    expect(await pictures().ancestorFor("projects/plan.md", "v1")).toEqual({ text: "the older version", etag: "v1" });
  });

  test("file waiting edits by account 13", async () => {
    as("ana");
    await putOutbox(openStore(), anasQueue());
    as("bo");
    expect([...(await neededEtags(openStore(), TEAM))("projects/plan.md")]).toEqual(["v1"]);
  });

  test("file waiting edits by account 14", async () => {
    await anaLeavesWork();
    await anasMirror();
    await forgetSavedCopies();
    await moveFiledWork("ana", "older");
    expect(await filedAncestor(mockMirror, "older", TEAM, "projects/plan.md", "v1")).toEqual({ text: "the older version", etag: "v1" });
    expect(Object.keys(raw()).filter((key) => parseFiled(key)?.account === "ana")).toEqual([]);
    as("ana");
    await drain();
    await sendPictures();
    expect(went).toEqual([]);
    as("older");
    await drain();
    await sendPictures();
    expect(went).toContain("older: Ana edit");
    expect(went).toContain("older: picture");
  });
});

describe("group 5", () => {
  test("file waiting edits by account 18", async () => {
    as("ana2");
    const id = await anasMeeting();
    expect(Object.keys(spooledAudioCounts())).toEqual([id]);
    await moveFiledWork("ana2", "older2");
    as("older2");
    expect((await loadMeetings(openStore(), TEAM)).records.map((record) => record.session.id)).toEqual([id]);
    expect(Object.keys(spooledAudioCounts())).toEqual([id]);
  });

  test("file waiting edits by account 19", async () => {
    as("ana3");
    await putOutbox(openStore(), anasQueue());
    as("bo");
    await putDraft(openStore(), TEAM, { path: "projects/bo.md", text: "Bo draft", baseEtag: null, savedAt: 1 });
    as("ana3");
    const move = joinedMover();
    as("bo"); // While the server is answering.
    await move("older3");
    expect((await getDraft(openStore(), TEAM, "projects/bo.md"))?.text).toBe("Bo draft");
    as("older3");
    expect((await getOutbox(openStore(), TEAM)).writes.map((write) => write.text)).toEqual(["Ana edit", "Ana new note"]);
    expect(await getDraft(openStore(), TEAM, "projects/bo.md")).toBeNull();
  });

  test("file waiting edits by account 20", async () => {
    as("ana4");
    const open = openStore();
    await putOutbox(open, anasQueue());
    await joinedMover()("older4");
    // The screen still open saves once more.
    await putDraft(open, TEAM, { path: "projects/late.md", text: "late words", baseEtag: null, savedAt: 2 });
    expect(Object.keys(raw()).filter((key) => parseFiled(key)?.account === "ana4")).toEqual([]);
    await drain();
    expect(went).toEqual([]);
    as("older4");
    expect((await getDraft(openStore(), TEAM, "projects/late.md"))?.text).toBe("late words");
  });

  test("file waiting edits by account 21", async () => {
    as("ana");
    expect(await pictures().queuePicture({ leaf: LEAF, src: PNG, contentType: "image/png" })).toBe(true);
    await forgetSavedCopies();
    as("bo");
    await forgetSavedCopies();
    await forgetDepartedContexts(["wBo"]);
    as("ana");
    expect(await pictures().devicePicture(LEAF)).toBe(PNG);
    await sendPictures();
    expect(went).toEqual(["ana: picture"]);
  });

  test("file waiting edits by account 22", async () => {
    as("ana");
    const first = pictures();
    const other = "paste-fedcba9876543210.png";
    await first.queuePicture({ leaf: LEAF, src: PNG, contentType: "image/png" });
    await first.queuePicture({ leaf: other, src: PNG, contentType: "image/png" });
    as("bo");
    await first.sendPictures(async () => (sent("picture"), LEAF));
    expect(went).toEqual([]);
    as("ana");
    // The account changes while the first is on its way.
    await first.sendPictures(async () => (sent("picture"), as("bo"), LEAF));
    expect(went).toEqual(["ana: picture"]);
  });

  test("file waiting edits by account 23", async () => {
    as("ana");
    const { meetings, open } = controller();
    await open();
    const id = await meetings.start({ title: "Ana meeting" });
    await tick(20);
    expect(went.length).toBeGreaterThan(0);
    went = [];
    as("bo");
    meetings.setNotes(id, "typed later");
    await meetings.sync().catch(() => {});
    await tick(20);
    // However it is asked.
    const { gateway } = (meetings as unknown as { config: { gateway: Record<string, (...args: unknown[]) => Promise<unknown>> } }).config;
    const asks = Object.keys(fakeGateway()).filter((name) => typeof gateway[name] === "function");
    expect(asks.length).toBeGreaterThan(0);
    for (const name of asks) await expect(gateway[name]!({})).rejects.toThrow(OtherAccountError);
    expect(went).toEqual([]);
    meetings.leaveAccount({ keep: true });
  });

  test("file waiting edits by account 24", async () => {
    as("ana");
    const store = openStore();
    let asked = 0;
    const transport = (during: () => void) => ({ mint: async () => (void (asked += 1), during(), "token") }) as never;
    await expect(mintFor(store, transport(() => {}))).resolves.toBe("token");
    await expect(mintFor(store, transport(() => as("bo")))).rejects.toThrow(OtherAccountError);
    expect(asked).toBe(2);
    await expect(mintFor(store, transport(() => {}))).rejects.toThrow(OtherAccountError);
    expect(asked).toBe(2);
  });
});

describe("group 4", () => {
  async function left() {
    localStorage.setItem(keyFor("outbox", TEAM), JSON.stringify(anasQueue()));
    localStorage.setItem(keyFor("draft", TEAM, "projects/draft.md"), JSON.stringify({ path: "projects/draft.md", text: "old draft", baseEtag: "v0", savedAt: 1 }));
    localStorage.setItem(liveKey("projects/live.md"), liveRecord("old live"));
    localStorage.setItem(keyFor("mail", TEAM, "%40ana/1"), JSON.stringify({ id: "1", at: "2026-12-01", chat: "x", thread: null, topic: "t", text: "old mail", tried: null, problem: null }));
    await keepPicture(mockMirror, currentEpoch(), "team", TEAM, { leaf: LEAF, src: PNG, pending: { contentType: "image/png" } }, 1);
    as("ana");
    const id = await anasMeeting();
    const key = Object.keys(raw()).find((one) => one.includes(id))!;
    localStorage.setItem(parseFiled(key)!.key, localStorage.getItem(key)!);
    localStorage.removeItem(key);
    for (const chunk of spool.held.values()) chunk.account = null;
  }

  test("file waiting edits by account 15", async () => {
    await left();
    const before = Object.keys(raw()).filter((key) => parseFiled(key)?.account === null).sort();
    expect(before).toHaveLength(5);
    for (const account of ["ana", "bo"]) {
      as(account);
      const store = openStore();
      await everySender();
      expect(await workspacesWithQueues(store)).toEqual([]);
      expect(await getDraft(store, TEAM, "projects/draft.md")).toBeNull();
      expect((await loadMeetings(store, TEAM)).records).toEqual([]);
      expect(spooledAudioCounts()).toEqual({});
      expect(await pictures().devicePicture(LEAF)).toBeNull();
      expect(await unfiledCounts(store, TEAM)).toEqual({ pending: 7, conflicted: 0, rejected: 0 });
      expect(await unsentOnDevice(null)).toEqual({ pending: 0, conflicted: 0, rejected: 0 });
      await forgetSavedCopies();
      expect((await forgetLocalCopies()).verdict).toBe("cleared");
      await forgetContextCopies(TEAM);
    }
    expect(went).toEqual([]);
    expect(Object.keys(raw()).filter((key) => parseFiled(key)?.account === null).sort()).toEqual(before);
    expect(spool.held.size).toBe(1);
    expect(await devicePicture(mockMirror, FILED_SCOPE, filedRoot(null, TEAM), LEAF)).toBe(PNG);
  });

  test("file waiting edits by account 25", async () => {
    as("ana");
    const count = async () => (await unfiledCounts(openStore(), TEAM)).pending;
    localStorage.setItem(liveKey("projects/live.md"), liveRecord("old live"));
    expect(await count()).toBe(1);
    // The same note once, however it waits.
    localStorage.setItem(keyFor("draft", TEAM, "projects/live.md"), JSON.stringify({ path: "projects/live.md", text: "old draft", baseEtag: "v0", savedAt: 1 }));
    expect(await count()).toBe(1);
    localStorage.setItem(keyFor("outbox", TEAM), JSON.stringify(enqueue(emptyOutbox(TEAM), { path: "projects/live.md", text: "old save", baseEtag: "v0", now: 1 })));
    expect(await count()).toBe(1);
    // Nothing left to send, another workspace, or filed: not here.
    localStorage.setItem(liveKey("projects/sent.md"), JSON.stringify({ version: 1, documentId: "d2", etag: "c2.d2.r1", snapshot: "", pending: [] }));
    localStorage.setItem(keyFor("draft", ANAS, "a.md"), JSON.stringify({ path: "a.md", text: "x", baseEtag: null, savedAt: 1 }));
    await openStore().set(liveKey("projects/mine.md"), liveRecord("mine"));
    expect(await count()).toBe(1);
    expect(await unsentOnDevice(null)).toEqual({ pending: 1, conflicted: 0, rejected: 0 });
  });

  test("file waiting edits by account 16", () => {
    as("ana");
    const box = enqueue(emptyOutbox(TEAM), { path: "a.md", text: "x", baseEtag: null, now: 1 });
    const api = buildOfflineNotesApi({
      workspaceId: TEAM, scope: "team", store: openStore(), ready: true, reachability: "online", outbox: box, unfiled: 2, lastDrain: null,
      mine: () => true, commit: () => {}, drain: () => {}, rememberSent: () => {}, undoTo: () => () => false,
      epochRef: { current: 0 }, outboxRef: { current: box }, draining: { current: false }, draftPending: { current: null }, draftTimer: { current: null },
    });
    expect(api.counts.pending).toBe(3);
    expect(api.ownCounts?.pending).toBe(1);
  });
});

test("file waiting edits by account 17", async () => {
  const { meetingId } = await anaLeavesWork();
  const [record] = (await loadMeetings(openStore(), TEAM)).records;
  as("bo");
  await saveMeeting(openStore(), { ...record!, workspaceId: TEAM }, currentTypingEpoch());
  await forgetLocalCopies();
  as("ana");
  expect((await loadMeetings(openStore(), TEAM)).records.map((one) => one.session.id)).toEqual([meetingId]);
  expect(MEETING).toHaveLength(24);
});
