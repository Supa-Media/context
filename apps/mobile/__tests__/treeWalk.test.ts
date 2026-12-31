import { describe, expect, test } from "@jest/globals";
import { WHOLE_LIST, changesSince, treePage } from "../features/offline/gatewayTree";
import type { ManifestPage } from "../features/offline/mirrorSync";

/**
 * A walk of a workspace's tree is the gateway's alone (SUPA-93): a page it does not give fails the walk, and the copy
 * keeps what it holds.
 *
 * Sabotage: answering `null` for a failed page, or retrying a first page, fails these.
 */

const page = (cursor: string | null): ManifestPage => ({ entries: [], folders: [], cursor, truncated: false, manifestUsable: true });

describe("treePage", () => {
  test("a dropped continuation is asked for once more at the same cursor, and seeds no catch-up", async () => {
    const asked: (string | undefined)[] = [];
    const gateway = async ({ cursor }: { cursor?: string }) => {
      asked.push(cursor);
      if (asked.length === 1) throw new Error("offline");
      return page(null);
    };
    expect(await treePage({ workspaceId: "w1", cursor: "g1", gateway })).toEqual({ ...page(null), unsure: true });
    expect(asked).toEqual(["g1", "g1"]);
  });

  test("a page the gateway does not give fails the walk: a first one at once, a later one after its second ask", async () => {
    for (const [cursor, asks] of [[undefined, 1], ["g1", 2]] as const) {
      let asked = 0;
      await expect(treePage({ workspaceId: "w1", cursor, gateway: async () => ((asked += 1), null) })).rejects.toThrow();
      expect(asked).toBe(asks);
    }
  });
});

describe("changesSince", () => {
  test("the object's marker is asked with; a cursor from anywhere else is the whole list, asked of nobody", async () => {
    const asked: unknown[] = [];
    const gateway = async (args: unknown) => (asked.push(args), { ...WHOLE_LIST, full: false });
    const marker = "object:0f8fad5b-d9cb-469f-a165-70867728950e";
    expect((await changesSince({ workspaceId: "w1", cursor: { privacy: marker }, gateway })).full).toBe(false);
    for (const privacy of ["nodes:e1", "e1"]) expect((await changesSince({ workspaceId: "w1", cursor: { privacy }, gateway })).full).toBe(true);
    expect(asked).toEqual([{ workspaceId: "w1", marker }]);
  });
});
