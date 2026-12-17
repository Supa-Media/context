import { describe, expect, test } from "@jest/globals";
import { manifestGatewayFirst } from "../features/offline/gatewayTree";
import type { ManifestPage } from "../features/offline/mirrorSync";

/**
 * A device's walk of a workspace's tree asks the workspace's object through the gateway first, as a browser tab's
 * does, and the control plane only when the gateway does not answer (@supa, 2026-12-16: device walks through the
 * control plane were most of the object's tree reads). A walk keeps the road its first page took.
 *
 * Sabotage: always asking `control`, or handing a gateway cursor to `control` after a failed page, fails these.
 */

const page = (cursor: string | null): ManifestPage => ({ entries: [], folders: [], cursor, truncated: false, manifestUsable: true }) as unknown as ManifestPage;

describe("manifestGatewayFirst", () => {
  test("a walk the gateway answers never asks the control plane", async () => {
    const via = new Map<string, "gateway" | "convex">();
    const asked: (string | undefined)[] = [];
    const gateway = async ({ cursor }: { workspaceId: string; cursor?: string }) => (cursor === undefined ? page("c1") : page(null));
    const control = async (cursor: string | undefined) => {
      asked.push(cursor);
      return page(null);
    };
    expect(await manifestGatewayFirst({ workspaceId: "w1", cursor: undefined, via, gateway, control })).toEqual(page("c1"));
    expect(await manifestGatewayFirst({ workspaceId: "w1", cursor: "c1", via, gateway, control })).toEqual(page(null));
    expect(asked).toEqual([]);
  });

  test("a gateway that does not answer the first page hands the walk to the control plane", async () => {
    const via = new Map<string, "gateway" | "convex">();
    const asked: (string | undefined)[] = [];
    let gatewayAsked = 0;
    const gateway = async () => ((gatewayAsked += 1), null);
    const control = async (cursor: string | undefined) => (asked.push(cursor), page(cursor === undefined ? "k1" : null));
    await manifestGatewayFirst({ workspaceId: "w1", cursor: undefined, via, gateway, control });
    await manifestGatewayFirst({ workspaceId: "w1", cursor: "k1", via, gateway, control });
    expect(asked).toEqual([undefined, "k1"]);
    expect(gatewayAsked).toBe(1);
  });

  test("a gateway page that fails mid-walk fails the walk, and its cursor never reaches the control plane", async () => {
    const via = new Map<string, "gateway" | "convex">([["w1", "gateway"]]);
    const asked: (string | undefined)[] = [];
    const gateway = async () => null;
    const control = async (cursor: string | undefined) => (asked.push(cursor), page(null));
    await expect(manifestGatewayFirst({ workspaceId: "w1", cursor: "g1", via, gateway, control })).rejects.toThrow();
    expect(asked).toEqual([]);
  });

  test("a build with no gateway road walks the control plane as before", async () => {
    const via = new Map<string, "gateway" | "convex">();
    const asked: (string | undefined)[] = [];
    const control = async (cursor: string | undefined) => (asked.push(cursor), page(null));
    await manifestGatewayFirst({ workspaceId: "w1", cursor: undefined, via, gateway: undefined, control });
    expect(asked).toEqual([undefined]);
  });
});
