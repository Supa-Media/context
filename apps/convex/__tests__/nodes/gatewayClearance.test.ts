/**
 * What a gateway-borne token reads at (`functions/lib/nodes/gatewayClearance.ts`): the workspace and the clearance come
 * off the person's grant, never off the request.
 *
 * Sabotage (temporary local edits, reverted):
 *  - `gatewayReadClearance` reading every grant as `private`: the first case fails;
 *  - dropping the `context:read` check, or trusting the expected workspace outside the grant's set: the last fails.
 */

import { describe, expect, test } from "vitest";
import type { Id } from "../../_generated/dataModel";
import { gatewayReadClearance } from "../../functions/lib/nodes/gatewayClearance";

describe("gatewayReadClearance", () => {
  const ws = "ws_1" as Id<"workspaces">;
  test("private only for an owner whose grant asked for it", () => {
    const owner = [{ workspaceId: ws, role: "owner" }];
    expect(gatewayReadClearance({ scopes: ["context:read", "context:private"], workspaces: owner }, ws)).toEqual({ workspaceId: ws, scope: "private", names: [], audience: "member" });
    expect(gatewayReadClearance({ scopes: ["context:read"], workspaces: owner }, ws)).toEqual({ workspaceId: ws, scope: "team", names: [], audience: "member" });
    const editor = [{ workspaceId: ws, role: "editor" }];
    expect(gatewayReadClearance({ scopes: ["context:read", "context:private"], workspaces: editor }, ws)).toEqual({ workspaceId: ws, scope: "team", names: [], audience: "member" });
  });
  test("a member's names are passed on, as the session carries them", () => {
    // 2026-11-03: dropped for every non-guest, so an AI connection's tree listing hid each chat home it was given.
    const member = [{ workspaceId: ws, role: "member", grantedNames: ["leads", "#home1234abcd"] }];
    expect(gatewayReadClearance({ scopes: ["context:read"], workspaces: member }, ws)).toEqual({ workspaceId: ws, scope: "team", names: ["leads", "#home1234abcd"], audience: "member" });
  });
  test("no read scope, or a context outside the grant's set, reads nothing", () => {
    const owner = [{ workspaceId: ws, role: "owner" }];
    expect(gatewayReadClearance({ scopes: ["context:capture"], workspaces: owner }, ws)).toBeNull();
    expect(gatewayReadClearance({ scopes: ["context:read"], workspaces: owner }, "ws_2")).toBeNull();
  });
});
