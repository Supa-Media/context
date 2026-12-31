/**
 * Notes' facts from the workspace object for the control plane's own readers (`functions/lib/nodes/objectFacts.ts`):
 * a List's props, the chaos score's extras and the map's links. Nothing stands in for an object that does not answer.
 *
 * Sabotage (temporary local edits, reverted): dropping the not-served check reads an empty table as "no links";
 * answering no path as linking where the object is silent skips a moved note's own links.
 */

import { describe, expect, it } from "vitest";
import { objectCandidates, objectChaosSource, objectLinking, objectLinkTable, objectNeighborRows, objectPropSource, objectPropsAt, type FactRows } from "../../functions/lib/nodes/objectFacts";
import type { FileStore } from "../../functions/lib/fileOps/store";

describe("object facts for the control plane's readers", () => {
  it("a List's props come from the object, and a path it lacks is absent", async () => {
    const rows: FactRows = async (request) => ({
      served: true,
      props: (request.paths ?? []).filter((path) => path !== "b.md").map((path) => ({ path, version: "o", sealed: false, props: `{"from":"object"}` })),
    });
    const found = await objectPropSource(rows).rows(["a.md", "b.md"]);
    expect([...found]).toEqual([["a.md", { version: "o", encrypted: false, props: `{"from":"object"}` }]]);
  });

  it("an object that fails, does not serve or is not asked answers nothing, and nothing stands in for it", async () => {
    for (const rows of [async () => ({ served: false }), async () => { throw new Error("down"); }, null] as (FactRows | null)[]) {
      expect((await objectPropSource(rows).rows(["a.md"])).size).toBe(0);
      expect(await objectChaosSource({} as never, "w" as never, rows).extras()).toBeNull();
      expect(await objectLinkTable(rows, {} as FileStore)).toBeNull();
      expect(await objectNeighborRows(rows, "a.md")).toBeNull();
    }
  });

  it("the chaos extras come from the object, its history from the control plane", async () => {
    const ctx = { runQuery: async () => ({ then: { all: 42, team: 7 } }) };
    const source = objectChaosSource(ctx as never, "w" as never, async () => ({ served: true, extras: [{ path: "long.md", lines: 2000, exempt: false, review: false }] }));
    expect([...(await source.extras())!.keys()]).toEqual(["long.md"]);
    expect(await source.weekAgo("team")).toBe(7);
  });

  it("the map's links come from the object, and a not-served answer is no table", async () => {
    const served = { list: async () => ({ objects: [{ key: "a.md" }, { key: "pic.png" }], truncated: false, delimitedPrefixes: [] }) } as unknown as FileStore;
    const table = await objectLinkTable(async () => ({ served: true, links: [["a.md", "name", "b"]], unparsed: 1 }), served);
    expect(table?.unparsed).toBe(1);
    expect(await objectLinkTable(async () => ({ served: false }), served)).toBeNull();
  });

  it("props at paths: the object's answer by path, null when it does not serve, so the caller keeps its row", async () => {
    const rows: FactRows = async (request) => ({ served: true, props: (request.paths ?? []).map((path) => ({ path, sealed: path === "s.md", props: path === "s.md" ? null : "{}" })) });
    const held = await objectPropsAt(rows, ["a.md", "s.md", "a.md"]);
    expect(held?.get("a.md")).toEqual({ sealed: false, props: "{}" });
    expect(held?.get("s.md")).toEqual({ sealed: true, props: null });
    expect(await objectPropsAt(async () => ({ served: false }), ["a.md"])).toBeNull();
    expect(await objectPropsAt(async () => { throw new Error("down"); }, ["a.md"])).toBeNull();
    expect(await objectPropsAt(null, ["a.md"])).toBeNull();
  });

  it("a move's candidates: the object's answer, its null kept (read every note), null too when it does not serve", async () => {
    expect(await objectCandidates(async () => ({ served: true, candidates: { pointing: ["b.md"], unparsed: [] } }), ["a.md"], [])).toEqual({ pointing: ["b.md"], unparsed: [] });
    expect(await objectCandidates(async () => ({ served: true, candidates: null }), ["a.md"], [])).toBeNull();
    expect(await objectCandidates(async () => ({ served: false }), ["a.md"], [])).toBeNull();
    expect(await objectCandidates(null, ["a.md"], [])).toBeNull();
  });

  it("which moved notes hold links: the object's answer, every one of them when it does not serve, so none is skipped", async () => {
    const asked: unknown[] = [];
    const rows: FactRows = async (request) => {
      asked.push(request);
      return { served: true, linking: ["a.md"] };
    };
    expect(await objectLinking(rows, ["a.md", "b.md"])).toEqual(["a.md"]);
    expect(asked).toEqual([{ ask: "linking", paths: ["a.md", "b.md"] }]);
    expect(await objectLinking(async () => ({ served: false }), ["a.md"])).toEqual(["a.md"]);
    expect(await objectLinking(async () => ({ served: true }), ["a.md"])).toEqual(["a.md"]);
    expect(await objectLinking(async () => { throw new Error("down"); }, ["a.md"])).toEqual(["a.md"]);
    expect(await objectLinking(null, ["a.md"])).toEqual(["a.md"]);
  });
});
