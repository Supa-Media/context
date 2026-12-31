import { describe, expect, test } from "@jest/globals";
import { gatewayReader, READ_ROUTE_TTL_MS, readRouteReader } from "../features/console/files/useReadNote";
import { gatewayBatchReader } from "../features/console/files/useReadNotes";

const { FLAGS } = require("../../../packages/shared/src/flags.cjs") as typeof import("../../../packages/shared/src/flags.cjs");

/**
 * The app's note reads outside the note browser, and its batch reads: the gateway's `POST /files/read` and
 * `POST /files/read-many`, and nothing else (SUPA-93, 2026-12-31).
 *
 * Sabotage, confirmed (applied, run, named case failing, reverted): dropping `peek` from the gateway call → "a preview
 * is a peek" fails.
 */

const ANSWER = {
  kind: "file",
  path: "areas/plan.md",
  text: "# Plan\n",
  etag: "c2.doc.rev1",
  visibility: "team",
  inherited: "team",
  exception: false,
  readOnly: false,
  encrypted: false,
};

function fakeFetch(answers: { status: number; body: unknown }[], sent: { url: string; init: RequestInit }[]) {
  return (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    const next = answers.shift();
    if (next === undefined) throw new TypeError("offline");
    return { status: next.status, json: async () => next.body } as Response;
  }) as unknown as typeof fetch;
}

function reader(options: { answers?: { status: number; body: unknown }[]; peek?: boolean }) {
  const sent: { url: string; init: RequestInit }[] = [];
  const read = gatewayReader({
    route: async () => ({ slug: "alice" }),
    token: async (_workspaceId, refresh) => (refresh === false ? "t1" : "t2"),
    endpoint: "https://gateway.test/mcp",
    fetchImpl: fakeFetch(options.answers ?? [], sent),
    ...(options.peek === undefined ? {} : { peek: options.peek }),
  });
  return { read: (path = "areas/plan.md") => read({ workspaceId: "ws1" as never, path }), sent };
}

describe("the flag", () => {
  test("is gone: every person's reads go to the gateway first", () => {
    expect(FLAGS["files.app-reads-in-objects"]).toBeUndefined();
  });
});

describe("a read", () => {
  test("the gateway's answer is the read, addressed by the workspace's slug", async () => {
    const { read, sent } = reader({ answers: [{ status: 200, body: ANSWER }] });
    expect((await read()).text).toBe("# Plan\n");
    expect(sent.map((s) => s.url)).toEqual(["https://gateway.test/@alice/files/read"]);
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ path: "areas/plan.md" });
  });

  test("a note that is not there, or held back, is FILE_NOT_FOUND, asked once", async () => {
    const { read, sent } = reader({ answers: [{ status: 404, body: { error: "not_found" } }] });
    await expect(read()).rejects.toMatchObject({ data: { code: "FILE_NOT_FOUND" } });
    expect(sent).toHaveLength(1);
  });

  test("a preview is a peek: no editing history started, no open counted", async () => {
    const { read, sent } = reader({ peek: true, answers: [{ status: 200, body: ANSWER }] });
    await read();
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ path: "areas/plan.md", peek: true });
  });

  test("a gateway that went out and did not come back is an error, not a second read", async () => {
    const { read } = reader({ answers: [] });
    await expect(read()).rejects.toThrow("Network request failed");
  });
});

describe("the slugs a read is addressed by", () => {
  test("are asked when a read is made, at most once a minute", async () => {
    let reads = 0;
    let clock = 0;
    const route = readRouteReader(async () => {
      reads += 1;
      return { slugs: new Map([["ws1", "alice"]]) };
    }, () => clock);
    expect(await route("ws1")).toEqual({ slug: "alice" });
    expect(await route("ws2")).toEqual({ slug: null });
    expect(reads).toBe(1);
    clock = READ_ROUTE_TTL_MS + 1;
    await route("ws1");
    expect(reads).toBe(2);
  });

  test("are none when they cannot be had, and the read is addressed by the grant alone", async () => {
    expect(await readRouteReader(async () => { throw new Error("offline"); })("ws1")).toEqual({ slug: null });
  });
});

function batchReader(answers: { status: number; body: unknown }[]) {
  const sent: { url: string; init: RequestInit }[] = [];
  const read = gatewayBatchReader({
    route: async () => ({ slug: "alice" }),
    token: async (_workspaceId, refresh) => (refresh === false ? "t1" : "t2"),
    endpoint: "https://gateway.test/mcp",
    fetchImpl: fakeFetch(answers, sent),
  });
  return { read: (paths: string[], plain?: boolean) => read({ workspaceId: "ws1" as never, paths, ...(plain === undefined ? {} : { plain }) }), sent };
}

const served = (path: string) => ({ path, outcome: "read", note: { ...ANSWER, path } });

describe("a batch", () => {
  test("is the gateway's answer, in the order asked", async () => {
    const { read, sent } = batchReader([{ status: 200, body: { results: [served("b.md"), served("a.md")] } }]);
    const answer = (await read(["a.md", "b.md"])) as unknown as { results: { path: string; note: { text: string } }[] };
    expect(answer.results.map((r) => [r.path, r.note.text])).toEqual([["a.md", "# Plan\n"], ["b.md", "# Plan\n"]]);
    expect(sent.map((s) => s.url)).toEqual(["https://gateway.test/@alice/files/read-many"]);
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ paths: ["a.md", "b.md"] });
  });

  test("a path the gateway left out is left out, which the caller counts as not done", async () => {
    const { read, sent } = batchReader([{ status: 200, body: { results: [served("c.md"), served("a.md")] } }]);
    const answer = await read(["a.md", "b.png", "c.md"], true);
    expect(answer.results.map((r) => r.path)).toEqual(["a.md", "c.md"]);
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ paths: ["a.md", "b.png", "c.md"], plain: true });
    expect(sent).toHaveLength(1);
  });

  test("a note's own error stays that note's, and a path nobody asked for is dropped", async () => {
    const { read } = batchReader([{ status: 200, body: { results: [{ path: "a.md", outcome: "error", code: "STORAGE_UNSAFE", message: "busy" }, served("zzz.md")] } }]);
    const answer = (await read(["a.md"])) as unknown as { results: { path: string; outcome: string; code?: string }[] };
    expect(answer.results).toEqual([{ path: "a.md", outcome: "error", code: "STORAGE_UNSAFE", message: "busy" }]);
  });

  test("a refusal is the whole batch's error", async () => {
    for (const [status, code] of [[403, "FORBIDDEN"], [503, "STORAGE_UNSAFE"]] as const) {
      const { read } = batchReader([{ status, body: { error: "x" } }]);
      await expect(read(["a.md", "b.md"])).rejects.toMatchObject({ data: { code } });
    }
  });

  test("a note past the gateway's byte budget is deferred, asked again by the caller", async () => {
    const { read } = batchReader([{ status: 200, body: { results: [served("a.md"), { path: "b.md", outcome: "deferred" }] } }]);
    const answer = (await read(["a.md", "b.md"])) as unknown as { results: { path: string; outcome: string }[] };
    expect(answer.results.map((r) => [r.path, r.outcome])).toEqual([["a.md", "read"], ["b.md", "deferred"]]);
  });

  test("too many batches is a failure to come back from later", async () => {
    const { read } = batchReader([{ status: 429, body: { error: "rate_limited" } }]);
    await expect(read(["a.md"])).rejects.toThrow("Network request failed");
  });

  test("a refused grant is minted again once", async () => {
    const { read, sent } = batchReader([{ status: 401, body: {} }, { status: 200, body: { results: [served("a.md")] } }]);
    await read(["a.md"]);
    expect(sent.map((s) => (s.init.headers as Record<string, string>).authorization)).toEqual(["Bearer t1", "Bearer t2"]);
  });

  test("a gateway that went out and did not come back is an error, not a second read", async () => {
    const { read } = batchReader([]);
    await expect(read(["a.md"])).rejects.toThrow("Network request failed");
  });
});
