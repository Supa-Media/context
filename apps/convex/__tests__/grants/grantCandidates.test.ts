/**
 * Shared with me's grant candidates from the person object (`lib/shares/grantCandidates.ts`, SUPA-93 step 2): off,
 * the object is never asked; on, only `via: "grant"` note rows are candidates, once each, across pages; an object that
 * cannot be reached throws and answers nothing from Convex.
 */
import { describe, expect, test, vi } from "vitest";
import { grantCandidatesFromPerson } from "../../functions/lib/shares/grantCandidates";
import { TEST_GATEWAY_SECRET } from "../fixtures.helpers";

const GATEWAY = "https://gateway.example.invalid";
const ws = "ws1" as never;

function stub(pages: unknown[] | "down") {
  const asked: Record<string, unknown>[] = [];
  vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    if (pages === "down") throw new Error("down");
    asked.push(JSON.parse(new TextDecoder().decode(init?.body as ArrayBuffer)));
    return Response.json(pages[asked.length - 1]);
  });
  return asked;
}
const ctx = { runMutation: async () => null } as never;

describe("grantCandidatesFromPerson", () => {
  test("off: nothing asked, null", async () => {
    const asked = stub([]);
    expect(await grantCandidatesFromPerson(ctx, ws, false)).toBeNull();
    expect(asked).toHaveLength(0);
  });
  test("on: grant note rows only, once each, across pages", async () => {
    const asked = stub([
      { rows: [{ fromWorkspaceId: "a", noteId: "n1", via: "grant" }, { fromWorkspaceId: "a", noteId: "n2", via: "share" }, { fromWorkspaceId: "a", folder: "f", via: "grant" }], next: "k" },
      { rows: [{ fromWorkspaceId: "a", noteId: "n1", via: "grant" }, { fromWorkspaceId: "b", noteId: "n3", via: "grant" }], next: null },
    ]);
    expect(await grantCandidatesFromPerson(ctx, ws, true)).toEqual([
      { workspaceId: "a", noteId: "n1" },
      { workspaceId: "b", noteId: "n3" },
    ]);
    expect(asked[1]).toMatchObject({ after: "k" });
  });
  test("unreachable object throws", async () => {
    stub("down");
    await expect(grantCandidatesFromPerson(ctx, ws, true)).rejects.toThrow();
  });
});
