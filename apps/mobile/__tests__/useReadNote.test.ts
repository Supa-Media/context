import { describe, expect, test } from "@jest/globals";
import { APP_READS_FLAG, gatewayFirstReader, READ_ROUTE_TTL_MS, readRouteReader } from "../features/console/files/useReadNote";

const { FLAGS, flagProblems, todayOf } = require("../../../packages/shared/src/flags.cjs") as typeof import("../../../packages/shared/src/flags.cjs");

/**
 * The app's note reads outside the note browser going through the gateway's `POST /files/read` for a person with
 * `files.app-reads-in-objects` (notes off Convex, part (b), approved by the owner on 2026-11-29), and the control
 * plane's `files.readNote` exactly as before otherwise.
 *
 * Sabotage, confirmed (applied, run, named case failing, reverted):
 *  1. Default on (`on: true` whatever the flags say, in `readRouteReader`) → "is off for anyone who has not been given
 *     it" and "is off when … the flag is not the person's" fail.
 *  2. Dropping `peek` from the gateway call → "a preview is a peek" fails.
 *  3. Never asking the control plane → "flag off asks the control plane only" and "409 not_object …" fail.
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

function reader(options: { on: boolean; answers?: { status: number; body: unknown }[]; peek?: boolean }) {
  const sent: { url: string; init: RequestInit }[] = [];
  const convex: unknown[] = [];
  const read = gatewayFirstReader({
    action: (async (args: unknown) => {
      convex.push(args);
      return { ...ANSWER, text: "from convex" };
    }) as never,
    route: async () => ({ on: options.on, slug: "alice" }),
    token: async (_workspaceId, refresh) => (refresh === false ? "t1" : "t2"),
    endpoint: "https://gateway.test/mcp",
    fetchImpl: fakeFetch(options.answers ?? [], sent),
    ...(options.peek === undefined ? {} : { peek: options.peek }),
  });
  return { read: (path = "areas/plan.md") => read({ workspaceId: "ws1" as never, path }), sent, convex };
}

describe("the flag", () => {
  test("is registered, well formed, and named as the reader checks it", () => {
    expect(APP_READS_FLAG).toBe("files.app-reads-in-objects");
    expect(FLAGS[APP_READS_FLAG]).toBeDefined();
    expect(flagProblems({ [APP_READS_FLAG]: FLAGS[APP_READS_FLAG] }, todayOf()).filter((p) => p.includes(APP_READS_FLAG))).toEqual([]);
  });

  test("is off for anyone who has not been given it", async () => {
    // Who has a flag is the console's; the code's default is a person with no flags, and that is off.
    expect(await readRouteReader(async () => ({ flags: [], slugs: new Map([["ws1", "alice"]]) }))("ws1")).toEqual({ on: false, slug: "alice" });
  });
});

describe("a read", () => {
  test("flag off asks the control plane only, with the same arguments, and sends nothing to the gateway", async () => {
    const { read, sent, convex } = reader({ on: false });
    expect((await read()).text).toBe("from convex");
    expect(convex).toEqual([{ workspaceId: "ws1", path: "areas/plan.md" }]);
    expect(sent).toEqual([]);
  });

  test("flag on is the gateway's answer, addressed by the workspace's slug, and the control plane is not asked", async () => {
    const { read, sent, convex } = reader({ on: true, answers: [{ status: 200, body: ANSWER }] });
    expect((await read()).text).toBe("# Plan\n");
    expect(sent.map((s) => s.url)).toEqual(["https://gateway.test/@alice/files/read"]);
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ path: "areas/plan.md" });
    expect(convex).toEqual([]);
  });

  test("409 not_object hands the read to the control plane", async () => {
    const { read, sent, convex } = reader({ on: true, answers: [{ status: 409, body: { error: "not_object" } }] });
    expect((await read()).text).toBe("from convex");
    expect(sent).toHaveLength(1);
    expect(convex).toHaveLength(1);
  });

  test("a preview is a peek: no editing history started, no open counted", async () => {
    const { read, sent } = reader({ on: true, peek: true, answers: [{ status: 200, body: ANSWER }] });
    await read();
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ path: "areas/plan.md", peek: true });
  });

  test("a gateway that went out and did not come back is an error, not a second read", async () => {
    const { read, convex } = reader({ on: true, answers: [] });
    await expect(read()).rejects.toThrow("Network request failed");
    expect(convex).toEqual([]);
  });
});

describe("whether a read goes to the gateway", () => {
  test("is asked when a read is made, at most once a minute", async () => {
    let reads = 0;
    let clock = 0;
    const route = readRouteReader(async () => {
      reads += 1;
      return { flags: [APP_READS_FLAG], slugs: new Map([["ws1", "alice"]]) };
    }, () => clock);
    expect(await route("ws1")).toEqual({ on: true, slug: "alice" });
    expect(await route("ws2")).toEqual({ on: true, slug: null });
    expect(reads).toBe(1);
    clock = READ_ROUTE_TTL_MS + 1;
    await route("ws1");
    expect(reads).toBe(2);
  });

  test("is off when the answer cannot be had, or the flag is not the person's", async () => {
    expect(await readRouteReader(async () => { throw new Error("offline"); })("ws1")).toEqual({ on: false, slug: null });
    // The saves flag is a different flag: it never turns reads on.
    expect(await readRouteReader(async () => ({ flags: ["files.app-saves-in-objects"], slugs: new Map() }))("ws1")).toEqual({ on: false, slug: null });
  });
});
