import { describe, expect, test } from "@jest/globals";
import { WHOLE_LIST, changesByRoad, manifestGatewayFirst } from "../features/offline/gatewayTree";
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
  test("a dropped continuation retries once at the same gateway cursor", async () => {
    const via = new Map<string, "gateway" | "convex">([["w1", "gateway"]]);
    const asked: (string | undefined)[] = [];
    const gateway = async ({ cursor }: { cursor?: string }) => {
      asked.push(cursor);
      if (asked.length === 1) throw new Error("offline");
      return page(null);
    };
    const control = async () => { throw new Error("wrong reader"); };
    expect(await manifestGatewayFirst({ workspaceId: "w1", cursor: "g1", via, gateway, control })).toEqual({ ...page(null), unsure: true });
    expect(asked).toEqual(["g1", "g1"]);
  });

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
    await expect(manifestGatewayFirst({ workspaceId: "w1", cursor: "g1", via, gateway: undefined, control })).rejects.toThrow();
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

/** Sabotage: sending either cursor down the other's road fails the first; asking on without a road fails the second. */
describe("changesByRoad", () => {
  const marker = { since: 0, after: "", privacy: "object:0f8fad5b-d9cb-469f-a165-70867728950e" };
  const asked: unknown[] = [];
  const answer = { ...WHOLE_LIST, full: false };
  const gateway = async (args: unknown) => (asked.push(["gateway", args]), answer);
  const control = async (args: unknown) => (asked.push(["control", args]), answer);

  test("each cursor goes back only to the road that gave it", async () => {
    await changesByRoad({ workspaceId: "w1", cursor: marker, gateway, control });
    for (const privacy of ["nodes:e1", "e1"]) await changesByRoad({ workspaceId: "w1", cursor: { since: 7, after: "k", privacy }, gateway, control });
    expect(asked).toEqual([
      ["gateway", { workspaceId: "w1", marker: marker.privacy }],
      ["control", { workspaceId: "w1", since: 7, after: "k", privacy: "nodes:e1" }],
      ["control", { workspaceId: "w1", since: 7, after: "k", privacy: "e1" }],
    ]);
  });

  test("a cursor whose road is not here is a whole list, never the other road's to answer", async () => {
    asked.length = 0;
    expect((await changesByRoad({ workspaceId: "w1", cursor: marker, gateway: undefined, control })).full).toBe(true);
    expect((await changesByRoad({ workspaceId: "w1", cursor: { ...marker, privacy: "nodes:e1" }, gateway, control: undefined })).full).toBe(true);
    expect(asked).toEqual([]);
  });
});
