import { describe, expect, test } from "@jest/globals";
import { listFolder } from "../features/console/files/fileBrowser/listFolder";

/**
 * One folder, from the gateway and nowhere else (SUPA-93). What each failure is decides whether the device's copy may
 * stand in: only for no answer at all.
 *
 * Sabotage: a 503 made a network error fails "an answer the gateway could not finish"; dropping `throwNotMember` fails
 * the pinned workspace's case.
 */

const row = (path: string) => ({ kind: "file", path, name: path.split("/").at(-1), visibility: "team", inherited: "team", exception: false, readOnly: false });
const listing = (path: string, entries: unknown[], extra = {}) => ({ kind: "listing", path, folderDefault: "team", manifestUsable: true, truncated: false, entries, ...extra });
const notMember = Object.assign(new Error("no"), { data: { code: "WORKSPACE_NOT_FOUND" } });

function world(answers: ({ status: number; body: unknown } | null)[], members = ["w1"]) {
  const sent: [string, string][] = [];
  const reach = {
    key: {},
    mint: async (workspaceId: string) => {
      if (!members.includes(workspaceId)) throw notMember;
      return `t-${workspaceId}`;
    },
    workspaces: async () => [{ workspaceId: "w1", slug: "alice", kind: "personal" }, { workspaceId: "wPin", slug: "context-lc", kind: "shared", pinned: true }],
  };
  const fetchImpl = (async (url: string, init: RequestInit) => {
    sent.push([url, (init.headers as Record<string, string>).authorization!]);
    const next = answers.shift() ?? null;
    if (next === null) throw new TypeError("offline");
    return { status: next.status, json: async () => next.body } as Response;
  }) as unknown as typeof fetch;
  return { sent, list: (path: string, workspaceId = "w1") => listFolder({ reach, endpoint: "https://gateway.test/mcp", workspaceId, path, fetchImpl }) };
}

describe("one folder", () => {
  test("is the gateway's listing", async () => {
    const w = world([{ status: 200, body: listing("areas", [row("areas/a.md")]) }]);
    expect((await w.list("areas")).entries.map((entry) => entry.path)).toEqual(["areas/a.md"]);
    expect(w.sent).toEqual([["https://gateway.test/files/tree", "Bearer t-w1"]]);
  });

  test("a built-in folder's default name is answered as the folder doing that job", async () => {
    const w = world([{ status: 200, body: listing("1-areas", [row("1-areas/a.md")], { carriedFrom: "areas" }) }]);
    expect((await w.list("areas")).path).toBe("1-areas");
    // Another folder's listing under no such word is not this folder's.
    await expect(world([{ status: 200, body: listing("1-areas", [row("1-areas/a.md")]) }]).list("areas")).rejects.toMatchObject({ data: { code: "STORAGE_UNSAFE" } });
  });

  test("no answer at all is a network error, so the device's copy may stand in", async () => {
    await expect(world([]).list("areas")).rejects.toThrow(TypeError);
  });

  test("a refusal clears the folder; an answer the gateway could not finish is asked again", async () => {
    await expect(world([{ status: 403, body: {} }]).list("areas")).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    for (const answer of [{ status: 503, body: {} }, { status: 400, body: { error: "invalid_request" } }, { status: 200, body: listing("areas", [row("other/a.md")]) }]) {
      await expect(world([answer]).list("areas")).rejects.toMatchObject({ data: { code: "STORAGE_UNSAFE" } });
    }
  });

  test("the pinned workspace is listed with this person's own grant; one they are not in is refused", async () => {
    const w = world([{ status: 200, body: listing("", [row("index.md")]) }]);
    await w.list("", "wPin");
    expect(w.sent).toEqual([["https://gateway.test/@context-lc/files/tree", "Bearer t-w1"]]);
    await expect(world([]).list("", "wElse")).rejects.toBe(notMember);
  });
});
