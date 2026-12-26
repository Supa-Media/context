/**
 * OPENING MAIL BEFORE ITS CODE IS HERE keeps the page on screen until it is, for 0.3 seconds at most (SUPA-430).
 *
 * SABOTAGE: open without waiting and 1 fails; drop the timer and 2 fails; make `cancel` do nothing and 3 fails.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { drawArrivedViewsAtOnce } from "../features/console/files/workspaceViewsNow";
import { HOLD_PAGE_MS, openWhenHere, stopWaitingForMail } from "../features/console/mailPage/openWhenHere";

beforeEach(() => {
  jest.useFakeTimers();
  drawArrivedViewsAtOnce(true);
});
afterEach(() => {
  stopWaitingForMail();
  drawArrivedViewsAtOnce(false);
  jest.useRealTimers();
});
const never = () => new Promise(() => {});
const settle = async () => {
  for (let at = 0; at < 5; at += 1) await Promise.resolve();
};

test("1: it opens when the code lands, once", async () => {
  const open = jest.fn();
  let land = () => {};
  openWhenHere(open, () => new Promise<void>((done) => (land = done)));
  await settle();
  expect(open).not.toHaveBeenCalled();
  land();
  await settle();
  jest.advanceTimersByTime(HOLD_PAGE_MS);
  expect(open).toHaveBeenCalledTimes(1);
});

test("2: it never waits longer than 0.3 seconds, and a lost chunk opens it at once", async () => {
  const open = jest.fn();
  openWhenHere(open, never);
  jest.advanceTimersByTime(HOLD_PAGE_MS - 1);
  expect(open).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1);
  expect(open).toHaveBeenCalledTimes(1);
  const lost = jest.fn();
  openWhenHere(lost, () => Promise.reject(new Error("gone")));
  await settle();
  expect(lost).toHaveBeenCalledTimes(1);
});

test("3: the last press wins", () => {
  const first = jest.fn();
  const second = jest.fn();
  openWhenHere(first, never);
  openWhenHere(second, never);
  jest.advanceTimersByTime(HOLD_PAGE_MS);
  expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1]);
  openWhenHere(first, never);
  expect(stopWaitingForMail()).toBe(true);
  jest.advanceTimersByTime(HOLD_PAGE_MS);
  expect(first).not.toHaveBeenCalled();
});

test("at once with the flag off, or in a build that carries its views whole", () => {
  const open = jest.fn();
  openWhenHere(open, null);
  drawArrivedViewsAtOnce(false);
  openWhenHere(open, never);
  expect(open).toHaveBeenCalledTimes(2);
});
