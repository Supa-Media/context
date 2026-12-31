import { describe, expect, jest, test } from "@jest/globals";
import { SearchDenied, appSearchBody, appSearchUrl, readAppSearch, readAppSearchEverywhere, searchEverywhereThroughGateway, searchThroughGateway } from "../features/console/search/gatewaySearch";

/**
 * The search bar's wire to the gateway's `POST /app/search` (`apps/mcp/src/http/appSearch.js`), the same search an AI
 * client runs (the search revamp, 2026-11-04). An answer that does not come, or that this build cannot read, is
 * `null`. The caller can use its local copy.
 *
 * Sabotage record (temporary local edits, reverted):
 *   `readAppSearch` keeping another workspace's hits     → "keeps only this workspace's hits" fails
 *   the re-mint after a refusal removed                  → "a refused grant is replaced once" fails
 *   a failed response read as an empty answer            → "anything but an answer is null" fails
 */

const answer = (hits: unknown[], extra: Record<string, unknown> = {}) => ({ hits, matchCount: hits.length, matchCountIsFloor: false, incomplete: false, ...extra });
const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("the bar's gateway search", () => {
  test("asks the gateway that serves the MCP endpoint, for one workspace", () => {
    expect(appSearchUrl("https://mcp.example.test/mcp")).toBe("https://mcp.example.test/app/search");
    expect(appSearchUrl("not a url")).toBeNull();
    expect(appSearchUrl("ftp://x.test/mcp")).toBeNull();
    expect(appSearchBody("plan", "nora")).toEqual({ query: "plan", workspaces: ["@nora"] });
    expect(appSearchBody("plan", "nora", "projects/")).toEqual({ query: "plan", workspaces: ["@nora"], prefix: "projects/" });
  });

  test("keeps only this workspace's hits, field by field", () => {
    const read = readAppSearch(
      answer([
        { workspace: "@nora", path: "a.md", title: "A", snippet: "about a", meaningOnly: true, secret: "x" },
        { workspace: "@other", path: "b.md", title: "B", snippet: "" },
        { workspace: "@nora", path: "c.md", title: "C", snippet: "" },
      ], { incomplete: true }),
      "nora",
    );
    expect(read).toEqual({
      hits: [
        { path: "a.md", title: "A", snippets: ["about a"], meaningOnly: true },
        { path: "c.md", title: "C", snippets: [] },
      ],
      indexMissing: false,
      indexIncomplete: true,
      reducedRecall: false,
      reducedRecallNotes: [],
    });
    expect(readAppSearch({ hits: [{ path: 1 }] }, "nora")).toBeNull();
    expect(readAppSearch("nope", "nora")).toBeNull();
  });

  test("a refused grant is replaced once, never in a loop", async () => {
    const tokens: Array<false | { rejected: string }> = [];
    const sent: string[] = [];
    const found = await searchThroughGateway({
      url: "https://mcp.example.test/app/search",
      token: async (refresh) => (tokens.push(refresh), refresh === false ? "old" : "new"),
      query: "plan",
      slug: "nora",
      fetchImpl: (async (_url: string, init: RequestInit) => {
        const auth = String((init.headers as Record<string, string>).Authorization);
        sent.push(auth);
        return auth.endsWith("old") ? ok({ error: "forbidden" }, 403) : ok(answer([{ workspace: "@nora", path: "p.md", title: "P", snippet: "" }]));
      }) as unknown as typeof fetch,
    });
    expect(found?.hits.map((hit) => hit.path)).toEqual(["p.md"]);
    expect(tokens).toEqual([false, { rejected: "old" }]);
    expect(sent).toEqual(["Bearer old", "Bearer new"]);
  });

  test("anything but an answer is null, so the bar can use the device", async () => {
    const ask = (fetchImpl: unknown) =>
      searchThroughGateway({ url: "https://mcp.example.test/app/search", token: async () => "t", query: "plan", slug: "nora", fetchImpl: fetchImpl as typeof fetch });
    expect(await ask(async () => ok({ error: "unavailable" }, 503))).toBeNull();
    expect(await ask(async () => { throw new Error("offline"); })).toBeNull();
    expect(await ask(async () => new Response("not json", { status: 200 }))).toBeNull();
    expect(await searchThroughGateway({ url: "https://x.test/app/search", token: async () => { throw new Error("Not authenticated"); }, query: "q", slug: "s" })).toBeNull();
  });

  test("every workspace in one answer, in the gateway's order, each row named by its workspace", async () => {
    const contexts = [
      { workspaceId: "ws_a", slug: "wren", displayName: "Wren" },
      { workspaceId: "ws_b", slug: "v2l", displayName: "V2L" },
    ];
    const read = readAppSearchEverywhere(
      answer([
        { workspace: "@wren", path: "bible/deuteronomy-23.md", title: "Deuteronomy 23", snippet: "" },
        { workspace: "@stranger", path: "x.md", title: "X", snippet: "" },
        { workspace: "@v2l", path: "meetings/a.md", title: "A", snippet: "s", loose: true },
      ]),
      contexts,
    );
    expect(read?.results.map((row) => [row.workspaceId, row.slug, row.path, row.loose ?? false])).toEqual([
      ["ws_a", "wren", "bible/deuteronomy-23.md", false],
      ["ws_b", "v2l", "meetings/a.md", true],
    ]);
    expect(read?.cursor).toBeNull();
    expect(read?.sources.map((source) => source.matchCount)).toEqual([1, 1]);
    const sent: unknown[] = [];
    const found = await searchEverywhereThroughGateway({
      url: "https://mcp.example.test/app/search",
      token: async () => "t",
      query: "Deut 23",
      contexts,
      fetchImpl: (async (_url: string, init: RequestInit) => (sent.push(JSON.parse(String(init.body))), ok(answer([])))) as unknown as typeof fetch,
    });
    expect(found?.results).toEqual([]);
    expect(sent).toEqual([{ query: "Deut 23", pages: true, workspaces: ["@wren", "@v2l"] }]);
    expect(await searchEverywhereThroughGateway({ url: "https://x.test/app/search", token: async () => "t", query: "q", contexts: [] })).toBeNull();
  });
});

test("a paged search keeps the cursor, timestamps and failure for the requested workspace", async () => {
  const contexts = [
    { workspaceId: "one", slug: "wren", displayName: "Wren" },
    { workspaceId: "two", slug: "plants", displayName: "Plants" },
  ];
  const fetchImpl = jest.fn(async (_url: string, init: RequestInit) => {
    expect(JSON.parse(String(init.body))).toEqual({ query: "garden", pages: true, cursor: "10", workspaces: ["@wren", "@plants"] });
    return ok({
      hits: [{ workspace: "@wren", path: "garden.md", edited: 123 }],
      sources: [
        { workspace: "@wren", state: "ok", matchCount: 22, matchCountIsFloor: true },
        { workspace: "@plants", state: "failed", matchCount: 0 },
      ],
      cursor: "20", matchCount: 22,
    });
  });
  const page = await searchEverywhereThroughGateway({
    url: "https://x.test/app/search", token: async () => "t", query: "garden", cursor: "10",
    contexts, fetchImpl: fetchImpl as unknown as typeof fetch,
  });
  expect(page?.sources.map(source => source.state)).toEqual(["ok", "failed"]);
  expect(page?.results[0]?.edited).toBe(123);
  expect(page?.cursor).toBe("20");
});

test.each([401, 403])("a final %i after grant renewal is a denial, not a network failure", async status => {
  const fetchImpl = jest.fn(async () => ok({}, status));
  const options = {
    url: "https://x.test/app/search", query: "garden", token: async () => "t", fetchImpl: fetchImpl as unknown as typeof fetch,
  };
  await expect(searchThroughGateway({ ...options, slug: "wren" })).rejects.toBeInstanceOf(SearchDenied);
  await expect(searchEverywhereThroughGateway({
    ...options, contexts: [{ workspaceId: "a", slug: "wren", displayName: "Wren" }],
  })).rejects.toBeInstanceOf(SearchDenied);
  expect(fetchImpl).toHaveBeenCalledTimes(4);
});

test("a workspace beyond the gateway limit is retryable", async () => {
  const contexts = Array.from({ length: 51 }, (_, index) => ({
    workspaceId: String(index), slug: "ws" + index, displayName: String(index),
  }));
  const page = await searchEverywhereThroughGateway({
    url: "https://x.test/app/search", query: "garden", token: async () => "t", contexts,
    fetchImpl: (async (_url, init) => {
      expect(JSON.parse(String(init?.body)).workspaces).toHaveLength(50);
      return ok(answer([]));
    }) as typeof fetch,
  });
  expect(page?.sources[50]).toMatchObject({ workspaceId: "50", state: "failed" });
  expect(page?.searchableCount).toBe(51);
});
