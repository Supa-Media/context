/** A bots folder that could not be read is asked for again, so one lost read does not leave every bot without a face. */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

jest.mock("convex/react", () => ({ useAction: () => async () => null }));

import { readBotFolders } from "../features/console/faces/useBotDirectory";
import type { ListNote } from "../features/console/files/listBlock/model";

const note = (path: string) => ({ path }) as ListNote;
const paths = (notes: readonly ListNote[]) => notes.map((each) => each.path);
beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

test("the folder that failed is read again, and the others are not", async () => {
  const asked: string[] = [];
  const drawn: string[][] = [];
  const read = async (folder: string) => {
    asked.push(folder);
    if (folder === "bots" && asked.filter((each) => each === "bots").length < 3) throw new Error("lost");
    return [note(`${folder}/buoy.md`)];
  };
  const done = readBotFolders(["bots", "people"], read, () => [], () => true, (notes) => void drawn.push(paths(notes)));
  await jest.advanceTimersByTimeAsync(60_000);
  await done;
  expect(asked).toEqual(["bots", "people", "bots", "bots"]);
  expect(drawn).toEqual([["people/buoy.md"], ["bots/buoy.md", "people/buoy.md"]]);
});

test("a failed read never takes away what is already drawn, and it gives up in the end", async () => {
  const drawn: string[][] = [];
  let asked = 0;
  const lost = async () => ((asked += 1), Promise.reject(new Error("lost")));
  const done = readBotFolders(["bots"], lost, () => [note("bots/kept.md")], () => true, (notes) => void drawn.push(paths(notes)));
  await jest.advanceTimersByTimeAsync(600_000);
  await done;
  expect(drawn).toEqual([]);
  expect(asked).toBe(4);
});

test("leaving the workspace stops the asking", async () => {
  let here = true;
  let asked = 0;
  const done = readBotFolders(["bots"], async () => ((asked += 1), Promise.reject(new Error("lost"))), () => [], () => here, () => {});
  await jest.advanceTimersByTimeAsync(100);
  here = false;
  await jest.advanceTimersByTimeAsync(60_000);
  await done;
  expect(asked).toBe(1);
});
