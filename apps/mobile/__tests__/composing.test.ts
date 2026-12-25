/**
 * @jest-environment jsdom
 */

import { describe, expect, test } from "@jest/globals";
import { isComposing } from "../features/engine/composing";

/**
 * THE ENTER THAT PICKS A JAPANESE OR CHINESE WORD IS NOT A SEND.
 *
 * Chromium marks that key `isComposing`. WebKit ends the composition first, so the same key arrives with
 * `isComposing` false and only `keyCode` 229 to tell it from a plain Enter.
 *
 * Sabotage (run, then restored): dropping the 229 arm fails the WebKit test here and in `texChatComposerMic.test.ts`.
 */
describe("a key pressed while an input method is choosing", () => {
  test("Chromium's shape counts", () => {
    expect(isComposing(new KeyboardEvent("keydown", { key: "Enter", isComposing: true }))).toBe(true);
  });
  test("WebKit's shape counts", () => {
    expect(isComposing(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229 } as KeyboardEventInit))).toBe(true);
  });
  test("a plain Enter does not", () => {
    expect(isComposing(new KeyboardEvent("keydown", { key: "Enter", keyCode: 13 } as KeyboardEventInit))).toBe(false);
  });
});
