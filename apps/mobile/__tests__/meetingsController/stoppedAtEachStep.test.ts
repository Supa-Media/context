import { afterEach, describe, expect, test } from "@jest/globals";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { continuationFromRecord } from "../../features/meetings/resume";
import { meetingLanding } from "../../features/meetings/landing";
import { MEETING_WRITE_SENTENCES } from "../../features/meetings/writeRefusals";
import { NETWORK, quiet, times, world, type How, type Stop, type World } from "./stopWorld";

/**
 * THE APP STOPPED AT EVERY STEP OF SAVING A MEETING, AND ONE NOTE EITHER WAY.
 *
 * Each story runs once untouched to count its steps. Then it runs again for each step and each way it can go wrong
 * there (`stopWorld.ts`), the app is opened again on what is left, and nobody presses anything. The meeting must end
 * as one note holding everything the device or the note had when it stopped, each phrase once.
 *
 * Sabotage, confirmed: a finalize that trusts whatever note is already there, a discard not marked as one, a renamed
 * meeting filed at a new path, and audio let go before its words are on the device.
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

/** Where today's saving is wrong, by step. `parked`: held on the device under "A different copy…", with every word. */
interface Known {
  neverStarted?: readonly number[];
  parked?: readonly string[];
}

async function everyStop(story: Story, check: (place: World, stop: Stop, name: string) => Promise<string[]>, known: Known = {}) {
  const { app } = await run(story);
  const steps = [...app.steps];
  expect(steps.length).toBeGreaterThan(5);
  const wrong: string[] = [];
  const neverStarted: number[] = [];
  const parked: string[] = [];
  let tried = 0;
  for (const [at, name] of steps.entries()) {
    const ways: How[] = NETWORK.test(name) ? ["before", "after", "lost", "refused"] : ["before", "after"];
    for (const how of ways) {
      const { place } = await run(story, { at, how });
      tried += 1;
      for (const line of await check(place, { at, how }, name))
        if (line === "NEVER STARTED") neverStarted.push(at + 1);
        else if (line === "PARKED") parked.push(`${how} ${at + 1}`);
        else wrong.push(`${how} step ${at + 1} (${name}): ${line}`);
    }
  }
  expect(wrong).toEqual([]);
  expect({ neverStarted, parked }).toEqual({ neverStarted: known.neverStarted ?? [], parked: known.parked ?? [] });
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
async function oneWholeNote(place: World, phrases: readonly string[]): Promise<string[]> {
  const kept = safe(place, phrases);
  const app = await place.reopen();
  const notes = place.said();
  const wrong: string[] = [];
  const records = app.controller.getSnapshot().records;
  // The two things saving gets wrong today. Each story says where; both lists only shrink.
  if (records.some(({ session }) => session.state === "idle")) return ["NEVER STARTED"];
  const parked = records.find(({ rejection }) => rejection?.message === MEETING_WRITE_SENTENCES.editedCopy);
  if (parked !== undefined) {
    const lost = kept.filter((phrase) => !parked.session.notes.includes(phrase) && !parked.session.transcript.some((row) => row.text === phrase));
    return lost.length === 0 && notes.length === 1 && meetingLanding(parked) !== null ? ["PARKED"] : [`parked and lost ${lost.join(", ")}`];
  }
  if (notes.length !== (kept.length > 0 ? 1 : 0)) wrong.push(`${notes.length} notes`);
  for (const phrase of phrases) {
    const count = notes.reduce((sum, { text }) => sum + times(text, phrase), 0);
    if (count > 1 || (count === 0 && kept.includes(phrase))) wrong.push(`"${phrase}" ${count} times`);
  }
  for (const { status } of notes) if (status !== "complete") wrong.push(`its note says ${status}`);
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
    const { steps, tried } = await everyStop(story, (place) => oneWholeNote(place, PHRASES), {
      neverStarted: [2],
      parked: [
        "after 6", "before 7", "after 7", "before 8", "after 8", "before 9", "refused 9", "after 12",
        "before 13", "after 13", "before 14", "after 14", "before 15", "before 16", "after 16", "before 17",
      ],
    });
    expect(steps.filter((name) => name === "write note").length).toBeGreaterThanOrEqual(3);
    expect(tried).toBeGreaterThan(40);
  });
});

describe("a meeting whose sound waits for a connection", () => {
  const PHRASES = ["sound 0", "sound 1", "sound 2", "typed by hand"];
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
    const { steps } = await everyStop(story, (place) => oneWholeNote(place, PHRASES), { neverStarted: [2] });
    expect(steps.filter((name) => name === "transcribe")).toHaveLength(3);
  });
});

describe("a meeting picked up again", () => {
  const PHRASES = ["opening words", "second part"];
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
    await everyStop(story, (place) => oneWholeNote(place, PHRASES), { neverStarted: [2, 11] });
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
    await everyStop(story, async (place) => {
      if (!place.held().some((record) => record.discarding)) return [];
      decided += 1;
      await place.reopen();
      const wrong: string[] = [];
      // A note already saved while it recorded stays, words and all: Discard takes this device's copy only.
      if (place.said().some(({ status }) => status !== "recording")) wrong.push("it was filed");
      if (place.spool.list().length > 0) wrong.push("its sound is still kept");
      if (place.held().length > 0) wrong.push("the device still holds it");
      return wrong;
    });
    // Between writing the decision down and forgetting the meeting: before or after each thing let go.
    expect(decided).toBeGreaterThanOrEqual(4);
  });
});
