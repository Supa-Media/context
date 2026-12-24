import { describe, expect, test } from "@jest/globals";
import { changesAnswer, changesThroughGateway, treeAnswer, treeThroughGateway, treeUrl } from "../features/offline/gatewayTree";
import { walkServerTree } from "../features/offline/serverTree";

/**
 * A browser tab's tree through the gateway (`gatewayTree.ts`, @supa 2026-12-16): read from the workspace's object in
 * one call, and the control plane asked whenever the gateway does not answer with a whole, well-formed page, so the
 * road can never leave a tab without its tree.
 *
 * Sabotage, confirmed: answering a 409 body as a page fails "a workspace the gateway hands back…"; accepting an entry
 * without its visibility fails "a malformed page is refused whole".
 */

const URL_ = "https://gateway.test/files/tree";
const ENTRY = { path: "areas/a.md", etag: "e1", size: 3, updatedAt: 5, noteId: "n1", visibility: "team", inherited: "team", exception: false, readOnly: false };
const PAGE = { entries: [ENTRY], folders: [{ path: "", visibility: "private" }, { path: "areas", visibility: "team" }], cursor: null, truncated: false, manifestUsable: true, source: "object" };

function fakeFetch(answers: { status: number; body: unknown }[], sent: { url: string; init: RequestInit }[] = []) {
  return (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    const next = answers.shift();
    if (next === undefined) throw new TypeError("offline");
    return { status: next.status, json: async () => next.body } as Response;
  }) as unknown as typeof fetch;
}

const token = async (refresh: false | { rejected: string }) => (refresh === false ? "t1" : "t2");

describe("the address", () => {
  test("is the gateway's origin, whatever path the endpoint has", () => {
    expect(treeUrl("https://gateway.test/mcp")).toBe(URL_);
    expect(treeUrl("https://gateway.test/@alice/mcp")).toBe(URL_);
    expect(treeUrl("not a url")).toBeNull();
    expect(treeUrl("ftp://gateway.test/mcp")).toBeNull();
  });
});

describe("the page", () => {
  test("is the manifest page the tab draws, the note id left out", () => {
    const { noteId: _noteId, ...drawn } = ENTRY;
    expect(treeAnswer(PAGE)).toEqual({ entries: [drawn], folders: PAGE.folders, cursor: null, truncated: false, manifestUsable: true });
  });

  test("a malformed page is refused whole, never drawn in part", () => {
    const broken = [
      null,
      { ...PAGE, entries: "x" },
      { ...PAGE, folders: undefined },
      { ...PAGE, cursor: 4 },
      { ...PAGE, truncated: true },
      { ...PAGE, manifestUsable: false },
      { ...PAGE, entries: [{ ...ENTRY, visibility: undefined }] },
      { ...PAGE, entries: [{ ...ENTRY, inherited: "" }] },
      { ...PAGE, entries: [{ ...ENTRY, exception: "no" }] },
      { ...PAGE, entries: [ENTRY, null] },
      { ...PAGE, folders: [{ path: 3, visibility: "team" }] },
    ];
    for (const body of broken) expect(treeAnswer(body)).toBeNull();
  });
});

describe("through the gateway", () => {
  test("sends the cursor and nothing else, with the grant", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const page = await treeThroughGateway({ url: URL_, token, cursor: "areas/a.md", fetchImpl: fakeFetch([{ status: 200, body: PAGE }], sent) });
    expect(page?.entries).toHaveLength(1);
    expect(sent[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(sent[0]!.init.body))).toEqual({ cursor: "areas/a.md" });
    expect((sent[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer t1");
    const first: { url: string; init: RequestInit }[] = [];
    await treeThroughGateway({ url: URL_, token, cursor: undefined, fetchImpl: fakeFetch([{ status: 200, body: PAGE }], first) });
    expect(JSON.parse(String(first[0]!.init.body))).toEqual({});
  });

  test("a workspace the gateway hands back, a refusal or no network is the control plane's to answer", async () => {
    for (const answer of [{ status: 409, body: { error: "not_object" } }, { status: 503, body: { error: "unavailable" } }, { status: 403, body: { error: "forbidden" } }]) {
      expect(await treeThroughGateway({ url: URL_, token, cursor: undefined, fetchImpl: fakeFetch([answer]) })).toBeNull();
    }
    expect(await treeThroughGateway({ url: URL_, token, cursor: undefined, fetchImpl: fakeFetch([]) })).toBeNull();
  });

  test("a refused grant is minted again once", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const page = await treeThroughGateway({ url: URL_, token, cursor: undefined, fetchImpl: fakeFetch([{ status: 401, body: {} }, { status: 200, body: PAGE }], sent) });
    expect(page).not.toBeNull();
    expect((sent[1]!.init.headers as Record<string, string>).authorization).toBe("Bearer t2");
  });

  test("a tab's walk draws the tree from the gateway's pages as it does from the control plane's", async () => {
    const pages = [
      { ...PAGE, entries: [ENTRY], cursor: "areas/a.md" },
      { ...PAGE, entries: [{ ...ENTRY, path: "areas/b.md" }], folders: [{ path: "", visibility: "private" }], cursor: null },
    ];
    const fetchImpl = fakeFetch(pages.map((body) => ({ status: 200, body })));
    const trees: Array<{ complete: boolean; value: Map<string, { entries: Array<{ path: string }> }> }> = [];
    const done = await walkServerTree({
      manifest: async (cursor) => (await treeThroughGateway({ url: URL_, token, cursor, fetchImpl }))!,
      mine: () => true,
      now: () => 1,
      onTree: (tree) => trees.push(tree as never),
    });
    expect(done).toBe(true);
    const whole = trees[trees.length - 1]!;
    expect(whole.complete).toBe(true);
    expect(whole.value.get("areas")!.entries.map((entry) => entry.path)).toEqual(["areas/a.md", "areas/b.md"]);
  });
});

/**
 * What changed since a marker (SUPA-203). Sabotage, confirmed: reading a 503 as "take the whole list" fails "a busy
 * gateway…"; dropping the `gone` check fails "anything unreadable…".
 */
describe("what changed", () => {
  const MARKER = "object:0f8fad5b-d9cb-469f-a165-70867728950e";
  const CHANGES = { changes: true, entries: [ENTRY], gone: ["b.md"], folders: [{ path: "areas", visibility: "team" }], goneFolders: ["old"], marker: MARKER, manifestUsable: true, source: "object" };
  const ask = (answers: { status: number; body: unknown }[], sent: { url: string; init: RequestInit }[] = []) =>
    changesThroughGateway({ url: URL_, token, marker: MARKER, fetchImpl: fakeFetch(answers, sent) });

  test("a whole list's marker is kept as the place to ask from, and one of any other shape is not", () => {
    expect(treeAnswer({ ...PAGE, marker: MARKER })).toMatchObject({ since: 0, privacy: MARKER });
    for (const marker of [undefined, 4, "nodes:e1", ""]) expect(treeAnswer({ ...PAGE, marker })).not.toHaveProperty("privacy");
    expect(treeAnswer({ ...PAGE, unsure: true })).toMatchObject({ unsure: true });
  });

  test("sends the marker and nothing else, and reads the changes", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const { noteId: _noteId, ...drawn } = ENTRY;
    expect(await ask([{ status: 200, body: CHANGES }], sent)).toEqual({
      full: false, entries: [drawn], gone: ["b.md"], folders: CHANGES.folders, goneFolders: ["old"], since: 0, after: "", more: false, privacy: MARKER, manifestUsable: true,
    });
    expect(JSON.parse(String(sent[0]!.init.body))).toEqual({ since: MARKER });
  });

  test("the whole list is taken when the gateway says so, or is one that does not know the ask", async () => {
    for (const answer of [{ status: 200, body: { full: true, source: "object" } }, { status: 400, body: { error: "invalid_request" } }, { status: 403, body: {} }, { status: 200, body: PAGE }]) {
      expect((await ask([answer])).full).toBe(true);
    }
  });

  test("a busy gateway, or none, is an ask that failed, never a reason for a whole list", async () => {
    for (const status of [500, 503, 429, 408]) await expect(ask([{ status, body: { error: "unavailable" } }])).rejects.toThrow();
    await expect(ask([])).rejects.toThrow();
    // The connection went after the 200, or a network's sign-in page answered: no body this app can read.
    await expect(ask([{ status: 200, body: null }])).rejects.toThrow();
  });

  test("anything unreadable is a whole list, never changes in part", () => {
    for (const broken of [{ marker: "nodes:e1" }, { marker: undefined }, { gone: [3] }, { gone: undefined }, { goneFolders: "x" }, { entries: [{ ...ENTRY, visibility: undefined }] }, { folders: [null] }, { manifestUsable: false }]) {
      expect(changesAnswer({ ...CHANGES, ...broken }).full).toBe(true);
    }
  });
});
