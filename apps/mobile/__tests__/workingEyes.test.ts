/**
 * A working bot's eyes (`faces/workingEyes.ts`): they move, they never leave the white of the eye, and they come back
 * to where a bot at rest has them.
 */

import { expect, test } from "@jest/globals";
import { BOT_CHARACTERS } from "../features/console/faces/botCharacterShapes";
import { AT_REST, LOOP_MS, lookAt, pupilAt } from "../features/console/faces/workingEyes";

const times = Array.from({ length: LOOP_MS / 20 }, (_, n) => n * 20);

test("a loop looks left, then right, then blinks, and starts and ends at rest", () => {
  const looks = times.map(lookAt);
  expect(Math.min(...looks.map((each) => each.turn))).toBeCloseTo(-1);
  expect(Math.max(...looks.map((each) => each.turn))).toBeCloseTo(1);
  expect(Math.min(...looks.map((each) => each.open))).toBeLessThan(0.2);
  for (const time of [0, LOOP_MS - 1, LOOP_MS]) expect(lookAt(time)).toMatchObject({ ...AT_REST });
});

test("nothing is drawn between two moves, and the next always comes", () => {
  for (const time of times) expect(lookAt(time).next).toBeGreaterThan(0);
  expect(lookAt(800).next).toBeGreaterThan(500);
  expect(times.filter((time) => lookAt(time).next < 40).length * 20).toBeLessThan(LOOP_MS / 3);
});

test("no pupil leaves the white of its eye, on any character", () => {
  for (const { eyes } of BOT_CHARACTERS) {
    for (const eye of eyes) {
      expect(pupilAt(eye, 0)).toBe(eye[4]);
      for (const turn of [-1, -0.5, 0.5, 1]) expect(Math.abs(pupilAt(eye, turn) - eye[0]) + eye[6]).toBeLessThanOrEqual(eye[2]);
    }
  }
});
