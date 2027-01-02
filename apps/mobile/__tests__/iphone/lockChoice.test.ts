/** Which card an app shows: the newer where the app was built with it, the earlier everywhere else, never both. */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import fs from "node:fs";
import path from "node:path";

const mockEarlier = {
  isAvailable: jest.fn(() => true),
  upsert: jest.fn(() => Promise.resolve()),
  end: jest.fn(() => Promise.resolve()),
  reconcile: jest.fn((_id: string | null) => Promise.resolve()),
};
const mockDoor = {
  enabled: jest.fn(() => true),
  draw: jest.fn(() => ({})),
  start: jest.fn(() => Promise.resolve()),
  update: jest.fn(() => Promise.resolve()),
  active: jest.fn(() => true),
  stop: jest.fn(() => Promise.resolve()),
  stopAll: jest.fn(() => Promise.resolve()),
  taps: jest.fn(() => () => {}),
};
let mockBuiltWithIt = false;
jest.mock("expo-modules-core", () => ({ requireOptionalNativeModule: () => mockEarlier }));
jest.mock("../../features/meetings/liveCard/voltraDoor", () => ({ hasVoltra: () => mockBuiltWithIt, voltraDoor: () => (mockBuiltWithIt ? mockDoor : null) }));

const payload = { meetingId: "mtg_0123456789abcdefghjk", controlToken: "ab".repeat(32), title: "Design review", phase: "recording" as const, recordedMs: 0, recordingSince: 1 };
const settled = async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); };
function activity(built: boolean) {
  mockBuiltWithIt = built;
  let made: typeof import("../../features/meetings/activity.native").meetingActivity | undefined;
  jest.isolateModules(() => { made = require("../../features/meetings/activity.native").meetingActivity; });
  return made!;
}
beforeEach(() => { jest.clearAllMocks(); });

describe("which recording card", () => {
  test("an app from before this release keeps the card it has, and has no buttons to hear", async () => {
    const meeting = activity(false);
    meeting.update(payload);
    meeting.end(payload.meetingId);
    meeting.reconcile(null);
    await settled();
    expect(mockEarlier.upsert).toHaveBeenCalledTimes(1);
    expect(mockEarlier.end).toHaveBeenCalledTimes(1);
    expect(mockEarlier.reconcile).toHaveBeenCalledTimes(1);
    expect(meeting.onControl).toBeUndefined();
    expect(mockDoor.start).not.toHaveBeenCalled();
  });

  test("an app with the newer one never draws the earlier, and always clears it", async () => {
    const meeting = activity(true);
    meeting.update(payload);
    await settled();
    expect(mockDoor.start).toHaveBeenCalledTimes(1);
    expect(mockEarlier.upsert).not.toHaveBeenCalled();
    meeting.reconcile(payload.meetingId);
    expect(mockEarlier.reconcile.mock.calls[0][0]).toBeNull();
    meeting.end(payload.meetingId);
    await settled();
    expect(mockDoor.stop).toHaveBeenCalledWith(payload.meetingId);
    expect(mockEarlier.end).toHaveBeenCalledTimes(1);
    expect(typeof meeting.onControl).toBe("function");
  });

  test("no file loads the package before the iPhone has said it has it", () => {
    const root = path.join(__dirname, "..", "..", "features");
    const files = (folder: string): string[] => fs.readdirSync(folder, { withFileTypes: true }).flatMap((each) => (each.isDirectory() ? files(path.join(folder, each.name)) : /\.tsx?$/.test(each.name) ? [path.join(folder, each.name)] : []));
    const loud = files(root).filter((file) => /^import (?!type )[^;]*@use-voltra/m.test(fs.readFileSync(file, "utf8")));
    expect(loud).toEqual([]);
  });
});
