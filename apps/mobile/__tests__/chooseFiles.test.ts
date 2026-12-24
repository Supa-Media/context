/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { chooseFiles, openChooser } from "../features/engine/chooseFiles";

/**
 * THE FILE CHOOSER'S INPUT IS KEPT UNTIL IT ANSWERS.
 *
 * WebKit forgets the answer of an input nothing refers to. A collection cannot be forced here, so what is held is
 * the reference itself: there while the chooser is open, gone once it has answered.
 *
 * Sabotage (run, then restored): dropping `open = input` fails all three.
 */
describe("choosing files", () => {
  beforeEach(() => {
    jest.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  function pick(files: File[]): void {
    const input = openChooser()!;
    Object.defineProperty(input, "files", { value: files });
    input.dispatchEvent(new Event("change"));
  }

  test("the input is held until files are picked, then let go", () => {
    const got: File[][] = [];
    chooseFiles({ accept: "image/*", multiple: true }, (files) => got.push(files));
    expect(openChooser()?.accept).toBe("image/*");
    expect(openChooser()?.multiple).toBe(true);
    const file = new File(["x"], "a.png");
    pick([file]);
    expect(got).toEqual([[file]]);
    expect(openChooser()).toBeNull();
  });

  test("closing the chooser says so and lets the input go", () => {
    const chosen = jest.fn();
    const cancelled = jest.fn();
    chooseFiles({ accept: "*" }, chosen, cancelled);
    openChooser()!.dispatchEvent(new Event("cancel"));
    expect(chosen).not.toHaveBeenCalled();
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(openChooser()).toBeNull();
  });

  test("an empty answer is a cancel, never an empty list", () => {
    const chosen = jest.fn();
    const cancelled = jest.fn();
    chooseFiles({ accept: "*" }, chosen, cancelled);
    pick([]);
    expect(chosen).not.toHaveBeenCalled();
    expect(cancelled).toHaveBeenCalledTimes(1);
  });
});
