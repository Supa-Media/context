/**
 * @jest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act } from "react";
import { mockConsoleState, mountConsole } from "./fixtures";
import type { MeetingsController } from "../../features/meetings/controller";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { forgetMeetingsOff, sayMeetingsOff } from "../../features/meetings/switchedOff";
import { memoryStore } from "../../features/offline/memory";
import { quiet, times, world, type World } from "../meetingsController/stopWorld";

/**
 * MEETINGS TURNED OFF IN THE MIDDLE OF A RECORDING, AND BACK ON.
 *
 * The console is the real one, over a real controller on a device that outlives it (`stopWorld.ts`). Its switch says what
 * is offered and decides nothing about a meeting that is running: the recording goes on, its page and End stay, and it
 * ends as one note, the app stopped in between or not. On again, the same meetings are there.
 *
 * Sabotage, confirmed: a console that ends a recording as the switch goes off, one that hides the running meeting, one
 * that keeps New meeting, and one that shows an unanswered switch as off.
 */
jest.mock("../../features/meetings/controller", () => {
  const actual = jest.requireActual<typeof import("../../features/meetings/controller")>("../../features/meetings/controller");
  // The console holds one controller for as long as the page lives. Here each launch of the app has its own.
  const listeners = new Set<() => void>();
  const { act: draw } = jest.requireActual<typeof import("react")>("react");
  const tell = () => draw(() => listeners.forEach((listener) => listener()));
  let app: MeetingsController = new actual.MeetingsController();
  let leave = app.subscribe(tell);
  const own = {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => app.getSnapshot(),
  };
  const meetings = new Proxy(own, {
    get: (_, key) => {
      if (Object.hasOwn(own, key)) return own[key as keyof typeof own];
      const value = (app as unknown as Record<PropertyKey, unknown>)[key];
      return typeof value === "function" ? value.bind(app) : value;
    },
  });
  const runs = (next: MeetingsController) => {
    leave();
    app = next;
    leave = app.subscribe(tell);
    tell();
  };
  return { ...actual, meetings, runs };
});
/** What the frame hands the side panel, and which workspace the Mac's own panel starts meetings for. */
const mockHanded: { joinMeeting?: unknown; resume?: { path: string } | null; mac?: unknown } = {};
jest.mock("../../features/console/layout/slots", () => {
  const actual = jest.requireActual<typeof import("../../features/console/layout/slots")>("../../features/console/layout/slots");
  return {
    ...actual,
    consoleAsidePanel: (given: Parameters<typeof actual.consoleAsidePanel>[0]) => {
      Object.assign(mockHanded, { joinMeeting: given.joinMeeting, resume: given.resume });
      return actual.consoleAsidePanel(given);
    },
  };
});
jest.mock("../../features/meetings/useMeetingOverlay", () => ({ useMeetingOverlay: (workspaceId: unknown) => void (mockHanded.mac = workspaceId) }));

const { meetings, runs } = jest.requireMock<{ meetings: MeetingsController; runs: (app: MeetingsController) => void }>("../../features/meetings/controller");

const switches = (enabled: boolean) => ({
  state: "ready", settingsError: null, canManage: true, actions: { setEnabled: () => {} },
  plugins: [{ id: "context-app-meetings", name: "Meetings", enabled, defaultEnabled: true, tools: [], surfaces: [], offMeans: "" }],
});

let place: World;
beforeEach(() => void (place = world()));
afterEach(() => {
  place.close();
  forgetMeetingsOff();
});

const PHRASES = ["said before", "said after", "typed after", "sound 0", "sound 1"];

/** Recording on a train: words, and sound waiting for a connection. */
async function recording(width: number) {
  const app = place.launch();
  runs(app.controller);
  await app.configured;
  mockConsoleState.contextPlugins = switches(true);
  const shown = mountConsole(width);
  app.online(false);
  let id = "";
  await act(async () => {
    id = await app.controller.start({ title: "Planning" });
    app.recorder.emit(fakeSegment(`${id}-mic-0-s000`, 0, "said before"));
    app.keep(id, 0);
    place.pass(20_000);
    await quiet();
  });
  return { app, id, shown };
}

async function turn(on: boolean, shown: ReturnType<typeof mountConsole>) {
  mockConsoleState.contextPlugins = switches(on);
  shown.again();
  await act(quiet);
}

const live = () => meetings.getSnapshot().live?.session;

function expectOneNote() {
  const notes = place.said();
  expect(notes.map(({ status }) => status)).toEqual(["complete"]);
  for (const phrase of PHRASES) expect([phrase, times(notes[0]!.text, phrase)]).toEqual([phrase, 1]);
  expect(place.spool.list()).toEqual([]);
}

describe.each([["a computer", 1440], ["a phone", 390]])("turned off while recording on %s", (_name, width) => {
  test("the recording goes on, ends as one note, and is there when it is turned on again", async () => {
    const { app, id, shown } = await recording(width);
    await turn(false, shown);
    expect(live()).toMatchObject({ id, state: "recording" });
    await act(async () => {
      app.recorder.emit(fakeSegment(`${id}-mic-1-s000`, 20_000, "said after"));
      app.controller.setNotes(id, "typed after");
      app.keep(id, 1);
      place.pass(20_000);
      await quiet();
      app.online(true);
      await app.controller.end();
      await app.controller.drainAudio();
      await app.controller.sync();
      await quiet();
    });
    expect(live()).toBeUndefined();
    expectOneNote();
    const kept = app.controller.getSnapshot().records.map(({ session }) => [session.id, session.notePath]);
    await turn(true, shown);
    expect(app.controller.getSnapshot().records.map(({ session }) => [session.id, session.notePath])).toEqual(kept);
    if (width > 1000) {
      shown.press(shown.find("aside-strip-meetings"));
      expect(shown.find(`aside-meeting-row-${id}`)).not.toBeNull();
    }
    expectOneNote();
  });

  test("an app stopped right after, and opened again with Meetings off, still ends it as one note", async () => {
    const { app, id, shown } = await recording(width);
    await turn(false, shown);
    await act(async () => {
      app.recorder.emit(fakeSegment(`${id}-mic-1-s000`, 20_000, "said after"));
      app.controller.setNotes(id, "typed after");
      app.keep(id, 1);
      await quiet();
    });
    shown.unmount();
    app.controller.reset();
    const opened = await place.reopen();
    runs(opened.controller);
    const again = mountConsole(width);
    await act(quiet);
    expectOneNote();
    expect(again.find("aside-strip-meetings")).toBeNull();
    await turn(true, again);
    expect(opened.controller.getSnapshot().records.map(({ session }) => [session.id, session.state])).toEqual([[id, "complete"]]);
  });
});

describe("what a computer's console offers", () => {
  const NEW = "New meeting";
  /** With the panel open, where Meetings is what it opens on. */
  const offers = (shown: ReturnType<typeof mountConsole>) => {
    if (shown.find("aside-unfold") !== null) shown.press(shown.find("aside-unfold"));
    const panel = document.body.textContent!.includes(NEW);
    shown.press(shown.find("console-create"));
    const make = [...document.body.querySelectorAll('[role="menuitem"]')].map((row) => row.textContent);
    expect(make.length).toBeGreaterThan(1);
    return { tab: shown.find("aside-tab-meetings") !== null, panel, make: make.includes(NEW) };
  };

  test("a workspace that never chose, one still being read and one that can't be read all keep Meetings", async () => {
    for (const plugins of [undefined, { state: "loading" }, { state: "failed", reason: "" }, switches(true)]) {
      mockConsoleState.contextPlugins = plugins;
      const shown = mountConsole(1440);
      await act(quiet);
      expect([plugins, offers(shown)]).toEqual([plugins, { tab: true, panel: true, make: true }]);
      shown.unmount();
    }
  });

  test("off, it has no Meetings tab and no table, and a running meeting is still opened from its pill", async () => {
    const { id, shown } = await recording(1440);
    await turn(false, shown);
    const pill = [...document.body.querySelectorAll<HTMLElement>("[aria-label]")].find((each) => /Planning/.test(each.getAttribute("aria-label")!));
    expect(pill).toBeDefined();
    shown.press(pill!);
    expect(mockConsoleState.paramsSet.at(-1)).toMatchObject({ meeting: id });
    expect(offers(shown)).toEqual({ tab: false, panel: false, make: false });
  });

  test("off, it has no Join and no Resume, and the Mac's panel starts nothing but keeps a meeting that is running", async () => {
    // A minute after it, which is when Resume is offered.
    const clock = jest.spyOn(Date, "now").mockReturnValue(Date.parse("2026-09-05T18:01:00.000Z"));
    const { app, shown } = await recording(1440);
    await turn(false, shown);
    expect(mockHanded).toMatchObject({ joinMeeting: null, mac: "w1" });
    await act(async () => {
      app.online(true);
      await app.controller.end();
      await app.controller.drainAudio();
      await app.controller.sync();
      await quiet();
    });
    expect(mockHanded).toEqual({ joinMeeting: null, resume: null, mac: null });
    await turn(true, shown);
    expect(mockHanded).toEqual({ joinMeeting: expect.any(Function), resume: expect.objectContaining({ path: expect.any(String) }), mac: "w1" });
    clock.mockRestore();
  });

  test("`?meetings=record` starts nothing with Meetings off, and is taken off the address", async () => {
    const app = place.launch();
    runs(app.controller);
    await app.configured;
    mockConsoleState.contextPlugins = switches(false);
    mockConsoleState.query = { meetings: "record" };
    mockConsoleState.paramsSet.length = 0;
    mountConsole(1440);
    await act(quiet);
    expect(mockConsoleState.paramsSet).toContainEqual({ meetings: undefined });
    expect(live()).toBeUndefined();
  });

  test("off in the person's own workspace, where meetings are filed, a shared one offers none either", async () => {
    sayMeetingsOff("w1", "own", () => memoryStore());
    mockConsoleState.selectedContextId = "w2";
    mockConsoleState.contextPlugins = switches(true);
    const shown = mountConsole(1440);
    await act(quiet);
    expect(offers(shown)).toEqual({ tab: false, panel: false, make: false });
  });
});
