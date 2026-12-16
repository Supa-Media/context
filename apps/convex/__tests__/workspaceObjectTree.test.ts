/**
 * The workspace object's whole-tree page for the app's file panel (`apps/mcp/src/workspaceStore/manifest.js`
 * `treePage`, served at the gateway's `POST /files/tree`) gives exactly what the control plane's `syncManifest` gives
 * a browser tab over the same rows (`lib/nodes/treeReads.ts` `manifestPage`): the same names, versions and note ids,
 * the same `visibility`, `inherited`, `exception` and `readOnly` on each, and the same folders, for every reader. A
 * tab that reads its tree from the object instead draws no row, and no folder, the control plane would not.
 *
 * Sabotage (each run alone, reverted): `judge.sees` removed from `treePage` fails every reader but the owner;
 * `folderVisibleAtScope` removed from its folders fails "team", "design" and "guest"; folders taken from visible keys
 * only fails "team" and "design" (a team folder whose only note is private: the panel still draws it, empty, as a
 * listing does).
 */

import { describe, expect, it } from "vitest";
import { syncManifest } from "../functions/lib/fileOps/syncManifest";
import { NO_BUCKET, nodesPagedStore, type NodePage } from "../functions/lib/nodes/manifestStore";
import { clearanceOf } from "../functions/lib/clearance";
import { NODE_PRIVACY_KEY, type NodeRow, type PrivacyMirror } from "../functions/lib/nodes/table";
import { treePage } from "../../mcp/src/workspaceStore/manifest.js";
import { judgeFor } from "../../mcp/src/workspaceStore/serve.js";
import { compareKeys } from "../../mcp/src/tree/served.js";

const folders = [
  { prefix: "projects", visibility: "team" },
  { prefix: "projects/secret", visibility: "private" },
  { prefix: "projects/secret/opened", visibility: "team" },
  { prefix: "design", visibility: "@design" },
  { prefix: "vault", visibility: "private" },
  { prefix: "vault/deep/shared", visibility: "team" },
  { prefix: "hidden", visibility: "private" },
];
const notes = [
  { path: "projects/plan-private.md", visibility: "private" },
  { path: "projects/for-design.md", visibility: "@design" },
  { path: "areas/shared.md", visibility: "team" },
  { path: "areas/opened-up.md", visibility: "team" },
  { path: "hidden/for-design.md", visibility: "@design" },
  { path: "projects/inner/secret.md", visibility: "private" },
];
const held = { etag: "m.1", accessVersion: 1, folders, notes };
const mirror = { etag: "m.1", invalid: false, folders, notes, rows: true } as unknown as PrivacyMirror;

const files: NodeRow[] = [
  { path: "projects/secret/rates.md", etag: "e1", size: 4, uploaded: 5, noteId: "n1" },
  { path: "projects/secret/opened/team.md", etag: "e2", noteId: "n2" },
  { path: "projects/plan.md", etag: "e3", size: 10, uploaded: 1000, noteId: "n3" },
  { path: "projects/plan-private.md", etag: "e4", noteId: "n4" },
  { path: "projects/for-design.md", etag: "e5", noteId: "n5" },
  { path: "projects/picture.png", etag: "e6", size: 7 },
  { path: "areas/shared.md", etag: "e7", noteId: "n7" },
  { path: "areas/mine.md", etag: "e8", noteId: "n8" },
  { path: "areas/opened-up.md", etag: "e8b", noteId: "n8b" },
  { path: "projects/inner/secret.md", etag: "e8c", noteId: "n8c" },
  { path: "design/brief.md", etag: "e9", noteId: "n9" },
  { path: "design/sub/deeper.md", etag: "e9b", noteId: "n9b" },
  { path: "todo.md", etag: "e10", noteId: "n10" },
  { path: ".context/plumbing.json", etag: "e11" },
  { path: "areas/.obsidian/x.json", etag: "e11b" },
  { path: "projectsX/next.md", etag: "e12", noteId: "n12" },
  { path: "Ünïcode/é.md", etag: "e13", noteId: "n13" },
  { path: "vault/deep/key.md", etag: "e14", noteId: "n14" },
  { path: "vault/deep/shared/open.md", etag: "e15", noteId: "n15" },
  { path: "hidden/only-private.md", etag: "e16", noteId: "n16" },
  { path: "hidden/for-design.md", etag: "e17", noteId: "n17" },
  { path: NODE_PRIVACY_KEY, etag: "e18" },
].sort((a, b) => compareKeys(a.path, b.path)) as NodeRow[];

const pages: NodePage = async (after, limit, root) => {
  const under = files.filter((row) => (root === undefined || row.path.startsWith(`${root}/`)) && (after === undefined || compareKeys(row.path, after) > 0));
  const page = under.slice(0, limit);
  return { rows: page, cursor: under.length > limit ? page[page.length - 1]!.path : null };
};

const objectRows = {
  rules: (audience: string) => (audience === "member" || audience === "guest" ? held : null),
  filesUnder: (prefix: string, after: string | null) =>
    files
      .filter((row) => row.path.startsWith(prefix) && (after === null || compareKeys(row.path, after) > 0))
      .map((row) => ({ ...row, size: row.size ?? null, uploaded: row.uploaded ?? null, noteId: row.noteId ?? null, kind: "file" })),
};

const readers = {
  owner: { clearance: clearanceOf("private"), object: { scope: "private", groups: [], audience: "member" } },
  team: { clearance: clearanceOf("team"), object: { scope: "team", groups: [], audience: "member" } },
  design: { clearance: clearanceOf("team", ["design"]), object: { scope: "team", groups: ["@design"], audience: "member" } },
  guest: { clearance: clearanceOf("team", ["#reads-as-guest"]), object: { scope: "team", groups: ["@#reads-as-guest"], audience: "guest" } },
} as const;

type Page = { entries: Array<Record<string, unknown>>; folders: Array<{ path: string; visibility: string }>; cursor: string | null };

const drawn = (entries: Array<Record<string, unknown>>) =>
  entries
    .filter((entry) => entry.path !== NODE_PRIVACY_KEY)
    .map((entry) => ({
      path: entry.path,
      etag: entry.etag,
      size: entry.size,
      updatedAt: entry.updatedAt,
      noteId: entry.noteId,
      visibility: entry.visibility,
      inherited: entry.inherited,
      exception: entry.exception,
      readOnly: entry.readOnly,
    }));
const folderSet = (pagesOf: Page[]) => {
  const all = new Map<string, string>();
  for (const page of pagesOf) for (const folder of page.folders) all.set(folder.path, folder.visibility);
  return [...all.entries()].sort(([a], [b]) => compareKeys(a, b));
};

/** Every page of the control plane's walk, as a tab follows it. */
async function convexWalk(clearance: (typeof readers)[keyof typeof readers]["clearance"], pageEntries: number): Promise<Page[]> {
  const out: Page[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page += 1) {
    const result = await syncManifest(nodesPagedStore(NO_BUCKET, pages, mirror), { clearance, pageEntries, ...(cursor === undefined ? {} : { cursor }) });
    out.push(result as unknown as Page);
    if (result.cursor === null) return out;
    cursor = result.cursor;
  }
  throw new Error("walk did not end");
}

function objectWalk(object: (typeof readers)[keyof typeof readers]["object"], limit: number): Page[] {
  const judge = judgeFor(objectRows as never, object as never, null);
  const out: Page[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 50; page += 1) {
    const result = treePage(objectRows as never, { limit, ...(cursor === null ? {} : { cursor }) }, judge) as Page & { served: boolean };
    expect(result.served).toBe(true);
    out.push(result);
    if (result.cursor === null) return out;
    cursor = result.cursor;
  }
  throw new Error("walk did not end");
}

describe("the workspace object's tree page matches the control plane's manifest", () => {
  for (const [who, reader] of Object.entries(readers)) {
    it(`${who} is drawn alike, whole`, async () => {
      const convex = await convexWalk(reader.clearance, 10_000);
      const object = objectWalk(reader.object, 10_000);
      expect(object).toHaveLength(1);
      expect(drawn(object[0]!.entries)).toEqual(drawn(convex.flatMap((page) => page.entries)));
      expect(folderSet(object)).toEqual(folderSet(convex));
    });

    for (const limit of [1, 2, 3, 5]) {
      it(`${who} is drawn alike a page of ${limit} at a time, every folder before its cursor named by then`, async () => {
        const convex = await convexWalk(reader.clearance, 10_000);
        const object = objectWalk(reader.object, limit);
        expect(drawn(object.flatMap((page) => page.entries))).toEqual(drawn(convex.flatMap((page) => page.entries)));
        expect(folderSet(object)).toEqual(folderSet(convex));
        // A tab draws a folder as soon as the cursor is past it (`serverTree.ts` `finishedBefore`): by then it is named.
        const whole = new Set(folderSet(convex).map(([path]) => path));
        const named = new Set<string>();
        for (const page of object) {
          for (const folder of page.folders) named.add(folder.path);
          if (page.cursor === null) continue;
          for (const path of whole) {
            if (path !== "" && page.cursor > `${path}/` && !page.cursor.startsWith(`${path}/`)) expect(named.has(path)).toBe(true);
          }
        }
      });
    }
  }

  it("never hands out the rules file, a plumbing key, or the name of a folder the reader cannot see", () => {
    const [page] = objectWalk(readers.team.object, 10_000);
    const paths = page!.entries.map((entry) => entry.path);
    expect(paths).not.toContain(NODE_PRIVACY_KEY);
    expect(paths.some((path) => String(path).split("/").some((segment) => segment.startsWith(".")))).toBe(false);
    expect(paths).not.toContain("projects/secret/rates.md");
    expect(paths).not.toContain("hidden/only-private.md");
    const named = page!.folders.map((folder) => folder.path);
    expect(named).not.toContain("hidden");
    expect(named).not.toContain(".context");
    expect(named).not.toContain("areas/.obsidian");
    expect(named).toContain("vault");
  });

  it("a reader the object cannot judge is not served, and nothing is named", () => {
    const rows = { ...objectRows, rules: () => null };
    const judge = judgeFor(rows as never, readers.team.object as never, null);
    expect(treePage(rows as never, {}, judge)).toEqual({ served: false });
    expect(treePage(objectRows as never, { cursor: "x\0y" }, judgeFor(objectRows as never, readers.team.object as never, null))).toEqual({ served: false });
  });
});
