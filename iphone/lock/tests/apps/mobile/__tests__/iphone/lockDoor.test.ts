/** The door to the iPhone: shut, and nothing loaded behind it, in an app built without the card. */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";

let mockHas = false;
let mockLoaded = 0;
const mockCalls: unknown[][] = [];
const mockClient = new Proxy({}, { get: (_target, name) => (...args: unknown[]) => { mockCalls.push([name, ...args]); return name === "addVoltraListener" ? { remove: () => mockCalls.push(["removed"]) } : name === "areLiveActivitiesEnabled" || name === "isLiveActivityActive" ? true : Promise.resolve(); } });
jest.mock("react-native", () => ({ Platform: { OS: "ios" }, TurboModuleRegistry: { get: (name: string) => (mockHas && name === "NativeVoltra" ? {} : null) } }));
jest.mock("@use-voltra/ios-client", () => { mockLoaded += 1; return mockClient; });

beforeEach(() => { mockLoaded = 0; mockCalls.length = 0; });
const load = () => {
  let made: typeof import("../../features/meetings/liveCard/voltraDoor") | undefined;
  jest.isolateModules(() => { made = require("../../features/meetings/liveCard/voltraDoor"); });
  return made!;
};

describe("the door to the iPhone's card", () => {
  test("is shut in the App Store's app, without loading anything", () => {
    mockHas = false;
    const { hasVoltra, voltraDoor } = load();
    expect(hasVoltra()).toBe(false);
    expect(voltraDoor()).toBeNull();
    expect(mockLoaded).toBe(0);
  });

  test("names the card by its meeting, opens it at the note, takes it away at once and hears its buttons", async () => {
    mockHas = true;
    const door = load().voltraDoor()!;
    const card = door.draw({ meetingId: "m", controlToken: "ab".repeat(32), title: "T", phase: "recording", recordedMs: 0, recordingSince: 1 });
    expect(card.lockScreen).toBeDefined();
    await door.start("m", card, "context://meetings/m");
    await door.update("m", card);
    await door.stop("m");
    await door.stopAll();
    door.taps(() => {})();
    expect(mockCalls.map((each) => each[0])).toEqual(["startLiveActivity", "updateLiveActivity", "stopLiveActivity", "endAllLiveActivities", "addVoltraListener", "removed"]);
    expect(mockCalls[0][2]).toEqual({ activityName: "m", deepLinkUrl: "context://meetings/m" });
    expect(mockCalls[1][1]).toBe("m");
    expect(mockCalls[2]).toEqual(["stopLiveActivity", "m", { dismissalPolicy: "immediate" }]);
    expect(mockCalls[4][1]).toBe("interaction");
  });
});
