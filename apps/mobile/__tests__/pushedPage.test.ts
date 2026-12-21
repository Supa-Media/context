/**
 * The pushed page on the web takes the visual viewport's height and place, so Safari's keyboard never covers what is
 * pinned to its foot. `flex: 0` was tried first: on the web that is a 0% basis, which beat the height and drew the
 * page 0 tall (the chat and bot settings came out blank).
 */

import { describe, expect, test } from "@jest/globals";
import { visualViewportBox } from "../features/design/components/PushedPage";

describe("visualViewportBox", () => {
  test("the page is the visible part's height, moved to where it has scrolled, with no flex basis to beat it", () => {
    const box = visualViewportBox({ height: 512, offsetTop: 40 });
    expect(box).toMatchObject({ height: 512, transform: [{ translateY: 40 }], flexBasis: "auto", flexGrow: 0, flexShrink: 0 });
    expect(box).not.toHaveProperty("flex");
  });

  test("off the web, or before the browser says, the page just fills its window", () => {
    expect(visualViewportBox(null)).toBeNull();
    expect(visualViewportBox(undefined)).toBeNull();
    expect(visualViewportBox({ height: 0, offsetTop: 0 })).toBeNull();
  });
});
