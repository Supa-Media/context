/**
 * A FOLDER LIST RE-READS AT MOST ONCE PER FLOOR FOR THE MIRROR'S SIGNALS.
 *
 * 2026-12-13, evening: the app's folder listings of one busy workspace went
 * from about 28 an hour to about 4,000 (`/files/folder-notes`), and its
 * workspace object fell behind; the delegate bar and the bot runner panel
 * missed their time budget and hid. A browser tab walks the workspace's tree
 * as often as every ten seconds while bots write, says "listed" after every
 * page and again at the end, and every open list re-read the server on each.
 *
 * Now a signal re-reads a list at most once per `LIST_SIGNAL_FLOOR_MS`, the
 * last one always kept, and a write still re-reads at once.
 *
 * Sabotage, confirmed: calling the listener on every signal again (the old
 * `mine`) fails "a burst of signals re-reads once now and once after the floor".
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { announceBucketWrite } from "../features/console/files/bucketWrites";
import { folderListSource, LIST_SIGNAL_FLOOR_MS } from "../features/offline/folderListSource";
import { publishMirrorListed, publishMirrorNotesChanged } from "../features/offline/mirrorEvents";

function browserSource() {
  return folderListSource({
    workspaceId: "w",
    scope: "team",
    canEdit: false,
    io: {} as never,
    openMirror: async () => null,
    needed: async () => () => new Set(),
    online: () => true,
  });
}

describe("folder list signal floor", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(1_000_000);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("a burst of signals re-reads once now and once after the floor", () => {
    const source = browserSource();
    const reads = jest.fn();
    const stop = source.subscribe!(reads);
    // One walk of a three-page tree, then a second walk ten seconds on.
    publishMirrorListed("w");
    publishMirrorListed("w");
    publishMirrorListed("w");
    jest.advanceTimersByTime(10_000);
    publishMirrorListed("w");
    publishMirrorNotesChanged("w");
    publishMirrorListed("w");
    expect(reads).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(LIST_SIGNAL_FLOOR_MS - 10_000);
    expect(reads).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(LIST_SIGNAL_FLOOR_MS * 4);
    expect(reads).toHaveBeenCalledTimes(2);
    stop();
  });

  test("a signal every ten seconds for an hour re-reads at most once per floor", () => {
    const source = browserSource();
    const reads = jest.fn();
    const stop = source.subscribe!(reads);
    for (let second = 0; second < 3_600; second += 10) {
      for (let page = 0; page < 3; page += 1) publishMirrorListed("w");
      jest.advanceTimersByTime(10_000);
    }
    expect(reads.mock.calls.length).toBeLessThanOrEqual(Math.ceil(3_600_000 / LIST_SIGNAL_FLOOR_MS) + 1);
    stop();
  });

  test("a write re-reads at once, and another workspace's signal reads nothing", () => {
    const source = browserSource();
    const reads = jest.fn();
    const stop = source.subscribe!(reads);
    publishMirrorListed("w");
    expect(reads).toHaveBeenCalledTimes(1);
    announceBucketWrite({ workspaceId: "w", path: "bots/a.md" });
    expect(reads).toHaveBeenCalledTimes(2);
    publishMirrorListed("other");
    announceBucketWrite({ workspaceId: "other", path: "x.md" });
    jest.advanceTimersByTime(LIST_SIGNAL_FLOOR_MS * 2);
    expect(reads).toHaveBeenCalledTimes(2);
    stop();
  });

  test("a list that stopped listening is not told by a waiting signal", () => {
    const source = browserSource();
    const reads = jest.fn();
    const stop = source.subscribe!(reads);
    publishMirrorListed("w");
    publishMirrorListed("w");
    stop();
    jest.advanceTimersByTime(LIST_SIGNAL_FLOOR_MS * 2);
    expect(reads).toHaveBeenCalledTimes(1);
  });
});
