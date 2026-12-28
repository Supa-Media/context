import { describe, expect, test } from "@jest/globals";
import { EDGE_ZONE, claimsEdgeSwipe, swipeGoesHome } from "../features/console/home/EdgeSwipeHome";

/**
 * A swipe in from the left edge goes Home (owner, 2026-10-16: "swipe to the
 * left and long press back ... let's add both"). Only from the edge, only
 * rightward, only more across than down, so a page's own sideways scrolling
 * and an ordinary vertical scroll stay the page's. Let go past 40% of the way,
 * or with a flick, and it goes (UI guide, section 6). The page following the
 * finger is `swipeFollows.test.ts`.
 *
 * SABOTAGE: dropping the `startX <= EDGE_ZONE` test fails the second; dropping
 * the `|dy| < dx` test fails the third.
 */
describe("the swipe Home", () => {
  test("from the edge, rightward, is claimed", () => {
    expect(claimsEdgeSwipe(4, 20, 3)).toBe(true);
  });

  test("a swipe that starts mid-page is the page's", () => {
    expect(claimsEdgeSwipe(EDGE_ZONE + 40, 60, 0)).toBe(false);
  });

  test("a scroll that drifts sideways is not a swipe", () => {
    expect(claimsEdgeSwipe(4, 20, 40)).toBe(false);
  });

  test("leftward, or hardly moved, is not a swipe", () => {
    expect(claimsEdgeSwipe(4, -30, 0)).toBe(false);
    expect(claimsEdgeSwipe(4, 6, 0)).toBe(false);
  });

  test("let go past 40% of the screen, it goes; short of it, it comes back", () => {
    expect(swipeGoesHome(160, 390, 0)).toBe(true);
    expect(swipeGoesHome(150, 390, 0)).toBe(false);
  });

  test("a flick goes from anywhere, and a flick back never does", () => {
    expect(swipeGoesHome(40, 390, 0.8)).toBe(true);
    expect(swipeGoesHome(10, 390, 0.8)).toBe(false);
    expect(swipeGoesHome(300, 390, -0.8)).toBe(false);
  });
});
