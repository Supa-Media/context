import { afterEach, describe, expect, test } from "@jest/globals";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { meetingsWaiting } from "../../features/meetings/protocol";
import { continuationFromRecord } from "../../features/meetings/resume";
import { NETWORK, quiet, times, world, type How, type Stop, type World } from "./stopWorld";

/**
 * THE APP STOPPED AT EVERY STEP OF SAVING A MEETING, AND ONE NOTE EITHER WAY.
 *
 * Each story runs once untouched to count its steps. Then it runs again for each step and each way it can go wrong
 * there (`stopWorld.ts`), the app is opened again on what is left, and nobody presses anything. The meeting must end
 * as one note holding everything the device or the note had when it stopped, each phrase once. Where the app was never
 * stopped, that is everything said and typed.
 *
 * Sabotage, confirmed: a finalize that trusts whatever note is already there, a discard not marked as one, a renamed
 * meeting filed at a new path, audio let go before its words are on the device, typing that is not kept, and a rename that is not.
 *
 * It says nothing of how saving works, so it holds the next one to the same.
 */

let here: World | null = null;
afterEach(() => {
  here?.close();
  here = null;
});

type Story = (place: World, app: ReturnType<World["launch"]>) => Promise<void>;

async function run(story: Story, stop?: Stop) {
  here?.close();
  const place = (here = world());
  const app = place.launch(stop);
  const told = (async () => {
    await app.configured;
    app.online(true);
    await story(place, app);
    await quiet();
  })();
  await Promise.race([told, app.death]);
  await quiet();
  return { place, app };
}

/** Whether the app was there to the end, so nothing it was told may be missing. */
const lived = (stop: Stop | undefined) => stop === undefined || stop.how === "lost" || stop.how === "refused";

async function everyStop(story: Story, check: (place: World, stop: Stop | undefined) => Promise<string[]>) {
  const { place: untouched, app } = await run(story);
  const steps = [...app.steps];
  expect(steps.length).toBeGreaterThan(5);
  expect(await check(untouched, undefined)).toEqual([]);
  const wrong: string[] = [];
  let tried = 0;
  for (const [at, name] of steps.entries()) {
    const ways: How[] = NETWORK.test(name) ? ["before", "after", "lost", "refused"] : ["before", "after"];
    for (const how of ways) {
      const { place } = await run(story, { at, how });
      tried += 1;
      for (const line of await check(place, { at, how })) wrong.push(`${how} step ${at + 1} (${name}): ${line}`);
    }
  }
  expect(wrong).toEqual([]);
  return { steps, tried };
}

/** What was safe somewhere when the app stopped: only that can be asked for afterwards. */
function safe(place: World, phrases: readonly string[]) {
  const held = place.held();
  const notes = place.said();
  return phrases.filter(
    (phrase) =>
      held.some(({ session }) => session.notes.includes(phrase) || session.transcript.some((row) => row.text === phrase)) ||
      notes.some(({ text }) => text.includes(phrase)) ||
      // Asked of what was ever recorded, so sound let go before its words were down is missed.
      [...place.recorded].some((index) => phrase === `sound ${index}`),
  );
}

/** Open the app again, and say everything that is not one whole note. */
async function oneWholeNote(place: World, stop: Stop | undefined, phrases: readonly string[], title: string): Promise<string[]> {
  const kept = lived(stop) ? phrases : safe(place, phrases);
  const called = lived(stop) ? title : place.held().at(-1)?.session.title;
  const app = await place.reopen();
  const notes = place.said();
  const wrong: string[] = [];
  const { records } = app.controller.getSnapshot();
  // Nothing is owed any more, so saving may stop when Meetings is turned off.
  const waiting = Object.entries(meetingsWaiting(records)).filter(([, ids]) => ids.length > 0);
  if (waiting.length > 0) wrong.push(`still waiting: ${JSON.stringify(waiting)}`);
  if (notes.length !== (kept.length > 0 ? 1 : 0)) wrong.push(`${notes.length} notes`);
  for (const phrase of phrases) {
    const count = notes.reduce((sum, { text }) => sum + times(text, phrase), 0);
    if (count > 1 || (count === 0 && kept.includes(phrase))) wrong.push(`"${phrase}" ${count} times`);
  }
  for (const { status, text } of notes) {
    if (status !== "complete") wrong.push(`its note says ${status}`);
    if (called !== undefined && !text.includes(`\n# ${called}\n`)) wrong.push(`its note is not called "${called}"`);
  }
  for (const { session } of records) {
    if (session.state !== "complete" && session.state !== "empty") wrong.push(`the device says ${session.state}`);
    if (session.state === "complete" && !place.notes.has(session.notePath ?? "")) wrong.push("the device points at no note");
  }
  if (place.spool.list().length > 0) wrong.push("sound is still kept");
  for (const [chunk, count] of place.heard) if (count > 2) wrong.push(`${chunk.slice(-1)} was transcribed ${count} times`);
  return wrong;
}

describe("a meeting saved as it records", () => {
  const PHRASES = ["opening words", "middle words", "closing words", "typed by hand"];
  const TITLE = "Planning the launch";
  const story: Story = async (place, { controller, recorder }) => {
    const id = await controller.start({ title: "Planning" });
    recorder.emit(fakeSegment(`${id}-mic-0-s000`, 0, "opening words"));
    place.pass(20_000);
    await quiet();
    await controller.sync();
    controller.setNotes(id, "typed by hand");
    recorder.emit(fakeSegment(`${id}-mic-1-s000`, 20_000, "middle words"));
    place.pass(20_000);
    await controller.pause();
    await quiet();
    await controller.sync();
    await controller.resume();
    controller.setTitle(id, "Planning the launch");
    recorder.emit(fakeSegment(`${id}-mic-2-s000`, 40_000, "closing words"));
    place.pass(20_000);
    await quiet();
    await controller.end();
  };

  test("is one whole note wherever the app stops", async () => {
    const { steps, tried } = await everyStop(story, (place, stop) => oneWholeNote(place, stop, PHRASES, TITLE));
    expect(steps.filter((name) => name === "write note").length).toBeGreaterThanOrEqual(3);
    expect(tried).toBeGreaterThan(40);
  });
});

describe("a meeting whose sound waits for a connection", () => {
  const PHRASES = ["sound 0", "sound 1", "sound 2", "typed by hand"];
  const TITLE = "On a train";
  const story: Story = async (place, app) => {
    const { controller } = app;
    app.online(false);
    const id = await controller.start({ title: "On a train" });
    for (const index of [0, 1, 2]) {
      app.keep(id, index);
      place.pass(20_000);
    }
    controller.setNotes(id, "typed by hand");
    await quiet();
    await controller.end();
    app.online(true);
    await controller.drainAudio();
    await controller.sync();
    await quiet();
    await controller.sync();
  };

  test("is one whole note wherever the app stops", async () => {
    const { steps } = await everyStop(story, (place, stop) => oneWholeNote(place, stop, PHRASES, TITLE));
    expect(steps.filter((name) => name === "transcribe")).toHaveLength(3);
  });
});

describe("a meeting picked up again", () => {
  const PHRASES = ["opening words", "second part"];
  const TITLE = "Interview";
  const story: Story = async (place, { controller, recorder }) => {
    const id = await controller.start({ title: "Interview" });
    recorder.emit(fakeSegment(`${id}-mic-0-s000`, 0, "opening words"));
    place.pass(60_000);
    await controller.end();
    await controller.sync();
    place.pass(60_000);
    const first = controller.getSnapshot().records.find(({ session }) => session.id === id)!;
    const part = await controller.continueMeeting({
      continues: continuationFromRecord(controller.getSnapshot().records, first)!, title: "Interview", destination: null,
    });
    recorder.emit(fakeSegment(`${part}-mic-0-s000`, 0, "second part"));
    place.pass(60_000);
    await quiet();
    await controller.end();
  };

  test("is one note holding both parts wherever the app stops", async () => {
    await everyStop(story, (place, stop) => oneWholeNote(place, stop, PHRASES, TITLE));
  });
});

describe("a meeting thrown away", () => {
  const story: Story = async (_place, app) => {
    const { controller, recorder } = app;
    const id = await controller.start({ title: "Private" });
    recorder.emit(fakeSegment(`${id}-mic-0-s000`, 0, "opening words"));
    app.keep(id, 1);
    await quiet();
    await controller.discard(id);
  };

  test("is not filed by a later launch once Discard was written down", async () => {
    let decided = 0;
    await everyStop(story, async (place, stop) => {
      // Decided once it is written down. Nothing on the device after the first write is a Discard that finished.
      const held = place.held();
      if (!lived(stop) && !held.some((record) => record.discarding) && !(held.length === 0 && stop!.at > 0)) return [];
      if (held.some((record) => record.discarding)) decided += 1;
      await place.reopen();
      const wrong: string[] = [];
      // A note already saved while it recorded stays, words and all: Discard takes this device's copy only.
      if (place.said().some(({ status }) => status !== "recording")) wrong.push("it was filed");
      if (place.spool.list().length > 0) wrong.push("its sound is still kept");
      if (place.held().length > 0) wrong.push("the device still holds it");
      return wrong;
    });
    // Stops between writing the decision down and forgetting the meeting: before or after each thing let go.
    expect(decided).toBeGreaterThanOrEqual(4);
  });
});

describe("a meeting made and never marked as recording", () => {
  /** Record stopped between its two writes, with whatever `leave` puts beside it. */
  async function halfStarted(leave: (place: World, id: string) => void) {
    const { place } = await run(async (_place, { controller }) => void (await controller.start({ title: "Barely" })), { at: 0, how: "after" });
    const [key, raw] = [...place.device][0]!;
    const { session } = JSON.parse(raw) as { session: { id: string; state: string } };
    expect(session.state).toBe("idle");
    leave(place, session.id);
    return { place, id: session.id, key };
  }
  const change = (place: World, more: { session?: object; checkpoint?: object }) => {
    const [key, raw] = [...place.device][0]!;
    const record = JSON.parse(raw);
    place.device.set(key, JSON.stringify({ ...record, ...more, session: { ...record.session, ...more.session } }));
  };

  test("is gone when there is nothing in it", async () => {
    const { place } = await halfStarted(() => {});
    const app = await place.reopen();
    expect(app.controller.getSnapshot().records).toEqual([]);
    expect(place.device.size).toBe(0);
    expect(place.notes.size).toBe(0);
  });

  test("is saved when something was typed", async () => {
    const { place } = await halfStarted((at) => change(at, { session: { notes: "typed by hand" } }));
    await place.reopen();
    expect(place.said()).toEqual([expect.objectContaining({ status: "complete", text: expect.stringContaining("typed by hand") })]);
  });

  test("is saved when its sound is still here", async () => {
    const { place } = await halfStarted((at, meetingId) => {
      void at.spool.keep({ meetingId, index: 0, offsetMs: 0, durationMs: 20_000 }, { kind: "bytes", bytes: Uint8Array.of(0), mimeType: "audio/wav" }, 0);
    });
    await place.reopen();
    expect(place.said()).toEqual([expect.objectContaining({ status: "complete", text: expect.stringContaining("sound 0") })]);
  });

  test("is kept while nobody can say whether it has sound", async () => {
    const { place } = await halfStarted(() => {});
    place.spool.restore = async () => { throw Error("index unavailable"); };
    const app = place.launch();
    await app.configured;
    expect(place.device.size).toBe(1);
  });
});
