/** @jest-environment jsdom */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { appsWaiting, forWorkspace } from "../../features/console/plugins/appsWaiting";
import { useMeetingsWaiting, useWaitingOver } from "../../features/meetings/host/useMeetingsWaiting";
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { deleteWaiting, leftWaiting, sendWaiting, wordsOnlyHere } from "../../features/meetings/leftWaiting";
import { meetingsAppOver } from "../../features/meetings/meetingsApp";
import { quiet, times, world, type World } from "./stopWorld";

/**
 * Meetings turned off with something still on the device: what the line under its switch counts, sends and deletes, over
 * the real controller, its real saves and a workspace that really holds the notes.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let place: World;
beforeEach(() => { place = world(); });
afterEach(() => place.close());

const NOTHING = { unsaved: [], onlyHere: [], removing: [] };
const everywhere = () => true;

/** A meeting that ended offline: a chunk of sound, typed notes, and no note anywhere. */
async function endedOffline() {
  const app = place.launch();
  await app.configured;
  app.online(false);
  const id = await app.controller.start({ title: "On a train" });
  app.keep(id, 0);
  place.pass(20_000);
  app.controller.setNotes(id, "typed by hand");
  await quiet();
  const left = () => leftWaiting(app.controller.getSnapshot(), everywhere);
  expect(left()).toEqual(NOTHING); // Recording says so itself.
  await app.controller.end();
  await quiet();
  expect(left()).toEqual({ unsaved: [id], onlyHere: [], removing: [] });
  return { ...app, id, left, meetings: meetingsAppOver(app.controller) };
}

/** A meeting whose note is saved. */
async function saved() {
  const app = place.launch();
  await app.configured;
  app.online(true);
  const id = await app.controller.start({ title: "Planning" });
  app.recorder.emit(fakeSegment(`${id}-mic-0-s000`, 0, "opening words"));
  place.pass(20_000);
  await app.controller.end();
  await app.controller.sync();
  await quiet();
  const left = () => leftWaiting(app.controller.getSnapshot(), everywhere);
  expect(left()).toEqual(NOTHING);
  return { ...app, id, left, meetings: meetingsAppOver(app.controller) };
}

test("Send now, offline, answers no and keeps everything", async () => {
  const { controller, meetings, left, id } = await endedOffline();
  expect(await sendWaiting(controller, meetings, left().unsaved)).toBe(false);
  expect(left()).toEqual({ unsaved: [id], onlyHere: [], removing: [] });
  expect(place.spool.list()).toHaveLength(1);
  expect(place.notes.size).toBe(0);
});

test("Send now, back online, writes one whole note and then nothing waits", async () => {
  const { controller, meetings, left, online } = await endedOffline();
  online(true);
  expect(await sendWaiting(controller, meetings, left().unsaved)).toBe(true);
  expect(left()).toEqual(NOTHING);
  expect(place.said()).toHaveLength(1);
  expect(times(place.said()[0]!.text, "sound 0")).toBe(1);
  expect(times(place.said()[0]!.text, "typed by hand")).toBe(1);
  expect(place.spool.list()).toEqual([]);
});

test("Delete takes the sound and the meeting off this device, and writes nothing", async () => {
  const { meetings, left, id } = await endedOffline();
  expect(await deleteWaiting(meetings, [id])).toBe(true);
  expect(left()).toEqual(NOTHING);
  expect(place.spool.list()).toEqual([]);
  expect(place.held()).toEqual([]);
  expect(place.notes.size).toBe(0);
});

test("what was typed after the note was saved can be copied, and deleting it leaves the saved note as it is", async () => {
  const { controller, meetings, left, id } = await saved();
  const before = [...place.notes.values()].map(({ text, version }) => ({ text, version }));
  controller.setNotes(id, "one more thing");
  await quiet();
  expect(left()).toEqual({ unsaved: [], onlyHere: [id], removing: [] });
  const words = wordsOnlyHere(controller.getSnapshot().records, [id]);
  expect(words).toContain("one more thing");
  expect(words).not.toContain("opening words"); // Already in the note.
  expect(await deleteWaiting(meetings, [id])).toBe(true);
  expect(left()).toEqual(NOTHING);
  expect([...place.notes.values()].map(({ text, version }) => ({ text, version }))).toEqual(before);
});

test("a meeting that went by itself while the question was open is no failure", async () => {
  const { meetings } = await saved();
  expect(await deleteWaiting(meetings, ["mtg_gone"])).toBe(true);
});

test("Send now while a save is already running waits for it, and doesn't say it failed", async () => {
  const { controller, meetings, left, online } = await endedOffline();
  const ids = left().unsaved;
  online(true);
  await controller.drainAudio();
  const running = controller.sync();
  expect(controller.getSnapshot().syncing).toBe(true);
  expect(await sendWaiting(controller, meetings, ids)).toBe(true);
  await running;
  expect(place.said()).toHaveLength(1);
});

const held = (id: string, over: object = {}, state = "complete") => ({
  session: { id, state, title: "Plan", notes: "", transcript: [], notePath: "a.md" },
  acked: { metadata: null, segmentIds: [], notes: null, finalized: true }, destination: null, ...over,
});

test("sound a finished note can't take any more is named as only here, never as something to send", () => {
  const records = [held("set-aside"), held("waiting-again"), held("done"), held("live", {}, "recording")] as never;
  const audio = { "set-aside": { kept: 1, waiting: 0 }, "waiting-again": { kept: 1, waiting: 1 }, live: { kept: 2, waiting: 2 } };
  expect(leftWaiting({ records, audio } as never, everywhere)).toEqual({ unsaved: [], onlyHere: ["set-aside", "waiting-again"], removing: [] });
  expect(wordsOnlyHere(records, ["set-aside"])).toBe("");
});

test("a delete that didn't finish is named as that, and nothing else", () => {
  const records = [held("going", { discarding: true }, "failed")] as never;
  expect(leftWaiting({ records, audio: { going: { kept: 1, waiting: 1 } } } as never, everywhere)).toEqual({ unsaved: [], onlyHere: [], removing: ["going"] });
});

describe("one workspace's switch names only its own meetings", () => {
  const open = (slug: string, kind: "personal" | "shared", role = "owner") => ({ slug, kind, role }) as never;
  const all = [{ slug: "ada" }, { slug: "team" }];
  const bound = (id: string, contextSlug: string | null) => held(id, { destination: contextSlug === null ? null : { kind: "personalInbox", contextSlug, folder: "" }, leftOver: [] });
  const records = [bound("mine", "ada"), bound("ours", "team"), bound("nowhere", null), bound("left", "old-team")] as never;
  test.each([
    ["the person's own, with what no other page would name", open("ada", "personal"), ["mine", "nowhere", "left"]],
    ["a shared one", open("team", "shared"), ["ours"]],
    ["somebody else's personal one", open("team", "personal", "editor"), ["ours"]],
    ["none open", null, []],
  ])("%s", (_name, here, ids) => {
    expect(leftWaiting({ records, audio: {} }, forWorkspace(here, all)).onlyHere).toEqual(ids);
  });
});

describe("what the page draws", () => {
  function lines(controller: Parameters<typeof useWaitingOver>[0]) {
    let drawn: ReturnType<typeof useWaitingOver> = [];
    const Probe = () => { drawn = useWaitingOver(controller, meetingsAppOver(controller), everywhere); return null; };
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe)));
    return { drawn: () => drawn, done: () => act(() => root.unmount()) };
  }

  test("an unfinished meeting is copied whole, though the server took its words: they are in no note yet", async () => {
    const { controller, id } = await endedOffline();
    const { records } = controller.getSnapshot();
    expect(records[0]!.acked.notes).toBe("typed by hand");
    expect(wordsOnlyHere(records, [id])).toBe("On a train\n\ntyped by hand");
  });

  test("Meetings' line is asked for by the id its switch goes by", () => {
    expect(appsWaiting["context-app-meetings"]).toBe(useMeetingsWaiting);
  });

  test("an unsaved meeting can be sent, copied and deleted, and the question says its sound goes too", async () => {
    const { controller, online } = await endedOffline();
    const page = lines(controller);
    const [line, more] = page.drawn();
    expect(more).toBeUndefined();
    expect(line!.words).toBe("1 meeting isn't fully saved yet. The rest is only on this device.");
    expect(line!.copy).not.toBeNull(); // What was typed.
    expect(line!.remove!.means).toMatch(/sound.*Copy takes only the words/);
    online(true);
    await act(async () => { expect(await line!.send!.run()).toBe(true); });
    expect(page.drawn()).toEqual([]);
    page.done();
  });

  test("sound alone has no Copy, and the question doesn't speak of one", () => {
    const snapshot = { records: [held("m")], audio: { m: { kept: 1, waiting: 0 } } };
    const page = lines({ subscribe: () => () => {}, getSnapshot: () => snapshot } as never);
    expect(page.drawn()[0]).toMatchObject({ copy: null, remove: { means: "The sound leaves this device for good. The saved notes stay." } });
    page.done();
  });

  test("words only here can't be sent, and Delete takes just those", async () => {
    const { controller, id } = await saved();
    controller.setNotes(id, "one more thing");
    await quiet();
    const page = lines(controller);
    const [line] = page.drawn();
    expect(line).toMatchObject({ send: null, words: "1 saved meeting has something that is only on this device." });
    await act(async () => { expect(await line!.remove!.run()).toBe(true); });
    expect(page.drawn()).toEqual([]);
    expect(place.notes.size).toBe(1);
    page.done();
  });
});

test("a different copy with no words named is copied whole", () => {
  const record = {
    session: { id: "m", state: "complete", title: "Plan", notes: "", transcript: [{ id: "s1", text: "ship it" }], notePath: "a.md" },
    acked: { metadata: null, segmentIds: ["s1"], notes: null, finalized: true }, leftOver: [],
  };
  expect(wordsOnlyHere([record] as never, ["m"])).toBe("Plan\n\nship it");
});

test("saving, and the pill that ends a recording, are the signed-in app's: no app's switch is asked first", () => {
  const layout = readFileSync(join(__dirname, "../../app/(app)/_layout.tsx"), "utf8");
  expect(layout).toMatch(/^ {2}useMeetingsSetup\(\{ enabled: authed \}\);$/m);
  expect(layout).toMatch(/^\s*<\w*RecordingPill \/>$/m);
});
