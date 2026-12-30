/**
 * A copy's access is set before its text is written, and where it cannot be set no copy is left (`copyTierWriter`,
 * `copyAccess.ts`). A store ruled by the tree's rows, with every write logged in order. Every value is fake.
 */
import { describe, expect, test } from "vitest";
import { type FileStore, copyPath } from "../../functions/lib/fileOps";
import { clearanceOf } from "../../functions/lib/clearance";
import { PRE_PARSED_RULES } from "../../../mcp/src/privacy/engine.js";
import { PRIVACY_KEY } from "../../functions/lib/privacy";

const LIST = "@#0190aaaa-0000-7000-8000-000000000001";
const OTHER = "@#0190aaaa-0000-7000-8000-000000000002";
const OWNER = clearanceOf("private");

function rowStore(refuse: (path: string) => boolean = () => false) {
  const files = new Map([
    ["held/a.md", "a\n"],
    ["pair/set/one.md", "one\n"],
    ["pair/set/two.md", "two\n"],
    ["pair/set/pic.png", "bytes"],
    ["pair/set/in/deep.md", "deep\n"],
  ]);
  const rules = [
    { prefix: "open", vis: "team" },
    { prefix: "listed", vis: LIST },
    { prefix: "pair", vis: "team" },
    { prefix: "pair/set/in", vis: LIST },
  ];
  const overrides = new Map([
    ["pair/set/two.md", OTHER],
    ["pair/set/pic.png", OTHER],
  ]);
  const log: string[] = [];
  const object = (key: string, text: string) => ({ etag: `e-${key}`, text: async () => text, arrayBuffer: async () => new TextEncoder().encode(text).buffer });
  const store = {
    capabilities: {},
    get: async (key: string) => {
      if (key === PRIVACY_KEY) return { etag: "rules-1", text: async () => "", [PRE_PARSED_RULES]: { rules, overrides } };
      return files.has(key) ? object(key, files.get(key)!) : null;
    },
    head: async (key: string) => (files.has(key) ? { etag: `e-${key}` } : null),
    put: async (key: string, value: unknown) => {
      log.push(`put ${key}`);
      files.set(key, String(value));
      return { etag: `e-${key}` };
    },
    delete: async (key: string) => {
      log.push(`delete ${key}`);
      files.delete(key);
    },
    list: async ({ prefix = "" }: { prefix?: string }) => ({ objects: [...files.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    treeListing: {
      list: async ({ prefix = "" }: { prefix?: string }) => ({ objects: [...files.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
      taken: async (paths: string[]) => ({ files: paths.filter((path) => files.has(path)), folders: [] }),
    },
    rowAccess: {
      setTier: async (path: string, tier: string, options: { folder?: boolean } = {}) => {
        if (refuse(path)) return { ok: false, code: "PENDING_FULL" };
        log.push(`${tier}${options.folder ? " folder" : ""} ${path}`);
        return { ok: true };
      },
    },
  };
  return { store: store as unknown as FileStore, files, log };
}

describe("a copy ruled by rows", () => {
  test("one note: private, then written", async () => {
    const f = rowStore();
    await copyPath(f.store, { from: "held/a.md", to: "open/a.md", clearance: OWNER });
    expect(f.log).toEqual(["private open/a.md", "put open/a.md"]);
  });

  test("a folder: its held-back subfolder first, then protected notes and pictures before any content", async () => {
    const f = rowStore();
    await copyPath(f.store, { from: "pair/set", to: "pair/new", clearance: OWNER });
    expect(f.log[0]).toBe("private folder pair/new/in");
    for (const path of ["pair/new/two.md", "pair/new/pic.png"]) expect(f.log.slice(0, 3)).toContain(`private ${path}`);
    expect(f.log.filter((line) => line.startsWith("private"))).toHaveLength(3);
    expect(f.log.filter((line) => line.startsWith("put"))).toHaveLength(4);
  });

  test("in a folder shared by a list, a copy has that folder's list and nothing is set on it", async () => {
    const f = rowStore();
    await copyPath(f.store, { from: "held/a.md", to: "listed/a.md", clearance: OWNER });
    expect(f.log).toEqual(["put listed/a.md"]);
  });

  test("access that cannot be set leaves no copy", async () => {
    const f = rowStore((path) => path === "pair/new/two.md");
    const before = [...f.files.keys()];
    await expect(copyPath(f.store, { from: "pair/set", to: "pair/new", clearance: OWNER })).rejects.toMatchObject({ code: "STORAGE_UNSAFE" });
    expect([...f.files.keys()]).toEqual(before);
    expect(f.log).not.toContain("put pair/new/two.md");
  });

  test("another writer's note survives a later refusal", async () => {
    const f = rowStore((path): boolean => {
      if (path !== "pair/new/two.md") return false;
      f.files.set("pair/new/one.md", "the other writer's edit");
      return true;
    });
    await expect(copyPath(f.store, { from: "pair/set", to: "pair/new", clearance: OWNER })).rejects.toMatchObject({ code: "STORAGE_UNSAFE" });
    expect(f.files.get("pair/new/one.md")).toBe("the other writer's edit");
    expect(f.log.some((entry) => /^(put|delete) /.test(entry))).toBe(false);
  });
});
