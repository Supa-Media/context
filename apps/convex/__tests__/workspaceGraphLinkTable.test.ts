/**
 * The map drawn from the links the workspace's object reads out of its notes (`lib/nodes/linkTable.ts`). Here the table
 * is built by the very parser the object runs, so the map's side is what is under test: a note is drawn only if
 * `canSee` passes, a link only if both ends are drawn, and a bare name resolves only among drawn notes.
 */

import { describe, expect, test } from "vitest";
import { clearanceOf } from "../functions/lib/clearance";
import { memoryStore, type MemoryStore } from "./storeStub.helpers";
import type { FileStore } from "../functions/lib/fileOps";
import { LINKS_BEHIND_MIN, LINKS_BEHIND_SHARE, linksBehind, workspaceGraph } from "../functions/lib/fileOps/graph";
import { PRIVACY_KEY } from "../functions/lib/privacy";
import { withLinkTable as withTable } from "./linkTable.helpers";
import { renderPrivacyManifest, setFolderVisibility, setVisibility } from "./seededRules.helpers";

type Bucket = MemoryStore & FileStore;
const OWNER = clearanceOf("private");
const TEAM = clearanceOf("team");

async function workspace(): Promise<Bucket> {
  const store = memoryStore() as Bucket;
  store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
  store.seed("1-projects/plan.md", "# Plan\n\nBudget in [[pay]], notes in [[notes]].\n");
  store.seed("1-projects/notes.md", "# Notes\n\nBack to [[plan]] and [the area](../2-areas/area.md).\n");
  store.seed("1-projects/sub/pay.md", "# Visible pay\n");
  store.seed("1-projects/pay.md", "# Pay\n\nTies to [[plan]] and [[notes]].\n");
  store.seed("2-areas/area.md", "# Area\n\nSee [[plan]].\n");
  await setFolderVisibility(store, { path: "1-projects", visibility: "team", clearance: OWNER });
  await setVisibility(store, { path: "1-projects/pay.md", visibility: "private", clearance: OWNER });
  return store;
}

function named(graph: Awaited<ReturnType<typeof workspaceGraph>>) {
  return {
    nodes: graph.nodes.map((node) => node.path),
    edges: graph.edges.map(([from, to]) => `${graph.nodes[from]!.path} > ${graph.nodes[to]!.path}`).sort(),
  };
}

describe("the map from the link table", () => {
  test("an owner sees every note and every link, with no note read", async () => {
    const table = await withTable(await workspace());
    const reads: string[] = [];
    const get = table.get.bind(table);
    table.get = async (key: string) => {
      reads.push(key);
      return get(key);
    };
    const graph = await workspaceGraph(table, OWNER);
    expect(named(graph)).toEqual({
      nodes: ["1-projects/notes.md", "1-projects/pay.md", "1-projects/plan.md", "1-projects/sub/pay.md", "2-areas/area.md"],
      edges: [
        "1-projects/notes.md > 1-projects/plan.md",
        "1-projects/notes.md > 2-areas/area.md",
        "1-projects/pay.md > 1-projects/notes.md",
        "1-projects/pay.md > 1-projects/plan.md",
        "1-projects/plan.md > 1-projects/notes.md",
        "1-projects/plan.md > 1-projects/pay.md",
        "2-areas/area.md > 1-projects/plan.md",
      ],
    });
    expect(graph.behind).toBe(false);
    expect(reads.filter((key) => key !== PRIVACY_KEY)).toEqual([]);
  });

  test("a note held back by name is not drawn, and no link to or from it is", async () => {
    const graph = named(await workspaceGraph(await withTable(await workspace()), TEAM));
    expect(graph.nodes).not.toContain("1-projects/pay.md");
    expect(graph.edges.some((edge) => edge.includes("1-projects/pay.md"))).toBe(false);
    // The bare [[pay]] beside plan.md is the hidden note's name: among the
    // notes a team reader may see, it is the one in sub/.
    expect(graph.edges).toContain("1-projects/plan.md > 1-projects/sub/pay.md");
  });

  test("many notes changed since their links were read make the map say it is catching up", async () => {
    const store = await withTable(await workspace());
    const table = (store as unknown as { linkTable: { unparsed: number } }).linkTable;
    table.unparsed = LINKS_BEHIND_MIN;
    expect((await workspaceGraph(store, OWNER)).behind).toBe(true);
  });

  test("a few just-saved notes do not: the next refresh brings their links in", async () => {
    // Every save leaves its note waiting until the next fill pass, so a
    // notice for these would be on almost whenever anybody is writing.
    const store = await withTable(await workspace());
    const table = (store as unknown as { linkTable: { unparsed: number } }).linkTable;
    table.unparsed = 3;
    expect((await workspaceGraph(store, OWNER)).behind).toBe(false);
  });

  test("the bar is a share of a big workspace, and never zero", () => {
    expect(linksBehind(0, 0)).toBe(false);
    expect(linksBehind(LINKS_BEHIND_MIN - 1, 10)).toBe(false);
    expect(linksBehind(LINKS_BEHIND_MIN, 10)).toBe(true);
    // 20,000 notes: 5% is 1,000, so 999 waiting is a normal busy afternoon.
    expect(linksBehind(999, 20_000)).toBe(false);
    expect(linksBehind(20_000 * LINKS_BEHIND_SHARE, 20_000)).toBe(true);
  });
});
