import { describe, expect, test } from "@jest/globals";

import { barPlace } from "../features/console/files/imageBlock/barPlace";

const ROW = { left: 100, width: 640 };
const BAR = { width: 406, height: 38 };
const at = (left: number, width: number, height: number, others: { left: number; width: number }[] = []) =>
  barPlace({ left, width, height }, ROW, others, BAR);

describe("a selected picture's bar", () => {
  test("is inside the top of a picture that holds it", () => {
    expect(at(100, 640, 423)).toEqual({ left: 8, top: 8 });
  });

  test("is beside a narrow picture, on the side with room", () => {
    expect(at(100, 160, 106)).toEqual({ left: 176, top: 8 });
    expect(at(580, 160, 106)).toEqual({ left: -422, top: 8 });
    expect(at(100, 96, 30)).toEqual({ left: 112, top: 8 });
  });

  test("starts on its own picture when another one is beside it", () => {
    expect(at(100, 200, 138, [{ left: 310, width: 200 }])).toEqual({ left: 8, top: 8 });
  });

  test("stays on a small centred picture, and inside the row", () => {
    expect(at(372, 96, 66)).toEqual({ left: -38, top: 8 });
  });

  test("on a phone stays inside a half-width picture", () => {
    expect(barPlace({ left: 20, width: 163, height: 112 }, { left: 20, width: 350 }, [], { width: 350, height: 84 })).toEqual({
      left: 0,
      top: 8,
    });
  });

  test("is under a picture too short to hold it, never on the words above", () => {
    expect(at(100, 640, 40)).toEqual({ left: 8, top: 56 });
  });
});
