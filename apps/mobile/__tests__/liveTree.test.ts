/**
 * Which folders the console keeps live from Convex (`useLiveTree.ts`): the
 * root always, the folder on screen, then expanded folders shallowest first,
 * within `LIVE_FOLDERS`, in one stable order so the same set is the same
 * subscription.
 */
import { describe, expect, test } from "@jest/globals";
import { LIVE_FOLDERS, convexWatches, liveFolders } from "../features/console/files/fileBrowser/useLiveTree";

describe("liveFolders", () => {
  test("the root is always live, alone when nothing is open", () => {
    expect(liveFolders(new Set(), null, false)).toEqual([""]);
  });

  test("a viewed folder is live, and a viewed note's folder", () => {
    expect(liveFolders(new Set(), "1-projects/a", true)).toEqual(["", "1-projects/a"]);
    expect(liveFolders(new Set(), "1-projects/a/note.md", false)).toEqual(["", "1-projects/a"]);
  });

  test("expanded folders join, in a stable order whatever order they opened in", () => {
    const one = liveFolders(new Set(["b", "a/x", "a"]), null, false);
    const two = liveFolders(new Set(["a", "b", "a/x"]), null, false);
    expect(one).toEqual(["", "a", "a/x", "b"]);
    expect(two).toEqual(one);
  });

  test("past the bound, the shallowest folders win, and the viewed one is never dropped", () => {
    const deep = Array.from({ length: LIVE_FOLDERS + 10 }, (_, index) => `x/${String(index).padStart(3, "0")}/y`);
    const expanded = new Set([...deep, "top"]);
    const live = liveFolders(expanded, "z/seen", true);
    expect(live).toHaveLength(LIVE_FOLDERS);
    expect(live).toContain("top");
    expect(live).toContain("z/seen");
    expect(live).toContain("");
  });
});

describe("convexWatches", () => {
  const base = { workspaceId: "w1", offline: false, servedBy: null, notServedBy: null, waitedFor: null, hasGateway: true };

  test("waits for the object's first word: no Convex subscription before it, within the grace", () => {
    expect(convexWatches(base)).toBe(false);
  });

  test("an object that serves keeps Convex off, even after the grace", () => {
    expect(convexWatches({ ...base, servedBy: "w1", waitedFor: "w1" })).toBe(false);
  });

  test("an object that says it does not serve, or a silent one past the grace, turns Convex on", () => {
    expect(convexWatches({ ...base, notServedBy: "w1" })).toBe(true);
    expect(convexWatches({ ...base, waitedFor: "w1" })).toBe(true);
  });

  test("another workspace's answer counts for nothing", () => {
    expect(convexWatches({ ...base, notServedBy: "w2" })).toBe(false);
    expect(convexWatches({ ...base, waitedFor: "w2" })).toBe(false);
    expect(convexWatches({ ...base, servedBy: "w2", notServedBy: "w1" })).toBe(true);
  });

  test("no gateway to ask means Convex at once; offline or no workspace means nothing", () => {
    expect(convexWatches({ ...base, hasGateway: false })).toBe(true);
    expect(convexWatches({ ...base, hasGateway: false, offline: true })).toBe(false);
    expect(convexWatches({ ...base, workspaceId: null, hasGateway: false })).toBe(false);
  });
});
