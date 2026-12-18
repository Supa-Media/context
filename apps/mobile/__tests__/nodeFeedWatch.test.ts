/**
 * Which workspaces a device's copy follows through the control plane's change log (`nodeFeedWatch.ts`), off Convex
 * (SUPA-93): a workspace whose object serves it never subscribes to `nodesFeed.head`, even in the moment before its
 * socket first speaks.
 *
 * Sabotage record (2026-12-18): dropping the `served` check in `convexFeedIds` fails "a workspace that said it is
 * served never asks Convex, even after the grace"; replacing the `waited || notServed` wait with "every unserved
 * workspace while online" fails "before the object speaks, nothing asks Convex" and "a workspace whose object says it
 * does not serve goes to Convex at once".
 */

import { describe, expect, test } from "@jest/globals";
import { convexFeedIds } from "../features/offline/nodeFeedWatch";

const ids = ["w1", "w2", "w3"];
const none = new Set<string>();

describe("the control plane's change log waits for the object", () => {
  test("before the object speaks, nothing asks Convex", () => {
    expect(convexFeedIds({ workspaceIds: ids, online: true, hasGateway: true, served: none, notServed: none, waited: false })).toEqual([]);
  });

  test("a workspace whose object says it does not serve goes to Convex at once", () => {
    expect(
      convexFeedIds({ workspaceIds: ids, online: true, hasGateway: true, served: none, notServed: new Set(["w2"]), waited: false }),
    ).toEqual(["w2"]);
  });

  test("a workspace that said it is served never asks Convex, even after the grace", () => {
    const served = new Map([["w1", "object:abc"]]);
    expect(convexFeedIds({ workspaceIds: ids, online: true, hasGateway: true, served, notServed: none, waited: true })).toEqual(["w2", "w3"]);
  });

  test("silence past the grace falls back to Convex", () => {
    expect(convexFeedIds({ workspaceIds: ids, online: true, hasGateway: true, served: none, notServed: none, waited: true })).toEqual(ids);
  });

  test("offline, or with no gateway to ask, every workspace keeps the log as before", () => {
    expect(convexFeedIds({ workspaceIds: ids, online: false, hasGateway: true, served: none, notServed: none, waited: false })).toEqual(ids);
    expect(convexFeedIds({ workspaceIds: ids, online: true, hasGateway: false, served: none, notServed: none, waited: false })).toEqual(ids);
  });
});
