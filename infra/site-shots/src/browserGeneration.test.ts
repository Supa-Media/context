/**
 * The generation of a person's browser (./browserUseLedger.ts `BrowseLedger`,
 * ./browserUseRoute.ts): a call runs only in the one it names, and
 * /browse/retire starts the next. Every sign-in here is made up.
 *
 * Sabotage record (2026-12-25), each a temporary local edit, reverted:
 * `admit` answering true fails "a call of an earlier generation"; `retire`
 * raising after the stop fails "holds when the vendor will not stop it";
 * `remember` without the compare fails "retired while its steps run".
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { BrowseLedger } from "./browserUseLedger";
import { browseOnBrowserUse, browserUseCdp, browserUseRunning, type Drive } from "./browserUseRoute";
import { OWNER, fakeIdle, kv, ledgerEnv, page } from "./browserUseTestKit";
import worker from "./index";

const READ = [{ do: "read" }];
const held = { cookies: [{ name: "sid", value: "made-up", domain: ".app.example", path: "/" }], storage: {} };
const idOf = (n: number) => `${String(n).padStart(8, "0")}-1111-1111-1111-111111111111`;

function world() {
  const browsers = new Map<string, boolean>();
  const flags = { stops: true };
  const during: { create?: () => Promise<unknown>; drive?: () => Promise<unknown>; stop?: () => Promise<unknown> } = {};
  const run = async (name: keyof typeof during) => {
    const hook = during[name];
    delete during[name];
    await hook?.();
  };
  const log: string[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/billing/account")) return Response.json({ totalCreditsBalanceUsd: 10 });
    if (method === "POST") {
      const id = idOf(browsers.size + 1);
      browsers.set(id, true);
      log.push(`start ${browsers.size}`);
      await run("create");
      return Response.json({ id, cdpUrl: `wss://s1.cdp.browser-use.com/${id}` }, { status: 201 });
    }
    const id = url.split("/browsers/")[1] ?? "";
    if (method === "PATCH") {
      await run("stop");
      if (!flags.stops) return new Response("down", { status: 503 });
      browsers.set(id, false);
      log.push(`stop ${Number(id.slice(0, 8))}`);
      return Response.json({ ok: true });
    }
    return Response.json({ id, status: "stopped", browserCost: "0.01", proxyCost: "0", proxyUsedMb: "0" });
  }) as typeof fetch;
  const drive = (async (session: { id: string }) => {
    log.push(`drive ${Number(session.id.slice(0, 8))}`);
    await run("drive");
    return { ...page, jar: held };
  }) as unknown as Drive;
  const book = new BrowseLedger(kv());
  const env = { ...ledgerEnv(book), BROWSER_IDLE: fakeIdle() };
  const call = async (path: string, body: Record<string, unknown> = {}) => {
    const response = await browseOnBrowserUse(env, path, { owner: OWNER, keep: true, steps: READ, ...body }, fetcher, drive);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return { book, browsers, call, during, env, fetcher, flags, log, up: () => [...browsers.values()].filter(Boolean).length };
}

beforeEach(() => void vi.spyOn(console, "log").mockImplementation(() => undefined));

describe("a browser's generation", () => {
  it("starts at 0, and each /browse/retire starts the next and stops the browser", async () => {
    const w = world();
    expect((await w.call("/browse/generation")).body).toEqual({ generation: 0, at: 0 });
    await w.call("/browse");
    expect((await w.call("/browse/retire")).body).toMatchObject({ generation: 1, closed: true });
    expect((await w.call("/browse/retire")).body).toMatchObject({ generation: 2, closed: true });
    expect((await w.call("/browse/generation")).body.generation).toBe(2);
    expect(w.log).toEqual(["start 1", "drive 1", "stop 1"]);
  });

  it("is each owner's own", async () => {
    const w = world();
    await w.call("/browse/retire", { owner: "b".repeat(64) });
    expect((await w.call("/browse/generation")).body.generation).toBe(0);
    expect((await w.call("/browse")).status).toBe(200);
  });

  it.each([{ generation: undefined }, { generation: 1 }, { generation: -3 }, { generation: "2" }])("refuses a call of an earlier generation before anything opens ($generation)", async ({ generation }) => {
    const w = world();
    await w.call("/browse/retire");
    await w.call("/browse/retire");
    const answer = await w.call("/browse", { generation, jar: held, profileNew: true });
    expect(answer.status).toBe(409);
    expect(answer.body.retired).toBe(true);
    expect(answer.body).not.toHaveProperty("jar");
    expect(w.log).toEqual([]);
    expect((await w.call("/browse", { generation: 2 })).status).toBe(200);
  });

  it("a call of a later one moves the owner to it, and the browser before it is stopped first", async () => {
    const w = world();
    await w.call("/browse");
    expect((await w.call("/browse", { generation: 3, steps: [{ do: "fill", ref: 2, value: "made-up", origin: "https://app.example", field: "password" }] })).status).toBe(200);
    expect(w.log).toEqual(["start 1", "drive 1", "stop 1", "start 2", "drive 2"]);
    expect((await w.call("/browse")).status).toBe(409);
  });

  it("holds when the vendor will not stop it: never driven or shown again, and stopped before the next one starts", async () => {
    const w = world();
    await w.call("/browse");
    w.flags.stops = false;
    let duringStop: unknown;
    w.during.stop = async () => {
      duringStop = (await w.call("/browse")).status;
    };
    expect((await w.call("/browse/retire")).body).toMatchObject({ generation: 1, closed: false });
    expect(duringStop).toBe(409);
    expect((await w.call("/browse")).status).toBe(409);
    expect((await w.call("/browse", { generation: 1 })).status).toBe(503);
    expect((await w.call("/browse/hold")).body).toEqual({ held: false });
    expect(await browserUseRunning(w.env, OWNER)).toBe(false);
    expect(await browserUseCdp(w.env, OWNER, w.fetcher)).toBeNull();
    expect(w.log).toEqual(["start 1", "drive 1"]);
    w.flags.stops = true;
    expect((await w.call("/browse", { generation: 1 })).status).toBe(200);
    expect(w.log).toEqual(["start 1", "drive 1", "stop 1", "start 2", "drive 2"]);
  });

  it.each([{ keep: true }, { keep: false }])("retired while its steps run, it is not kept and hands nothing back (keep $keep)", async ({ keep }) => {
    const w = world();
    w.during.drive = () => w.call("/browse/retire");
    const answer = await w.call("/browse", { keep });
    expect(answer.status).toBe(409);
    expect(answer.body).toEqual({ retired: true, error: "this browser was signed out" });
    expect(await w.book.recall(OWNER)).toBeNull();
    expect(w.up()).toBe(0);
  });

  it("retired in a browser already running, the same", async () => {
    const w = world();
    await w.call("/browse");
    w.during.drive = () => w.call("/browse/retire");
    expect((await w.call("/browse")).status).toBe(409);
    expect(await w.book.recall(OWNER)).toBeNull();
    expect(w.up()).toBe(0);
  });

  it("retired while the browser starts, no step runs and it is stopped", async () => {
    const w = world();
    w.during.create = () => w.call("/browse/retire");
    expect((await w.call("/browse", { jar: held })).status).toBe(409);
    expect(w.log).toEqual(["start 1", "stop 1"]);
  });

  it("answers 503, and runs nothing, when the ledger can't be read", async () => {
    const w = world();
    const down = async () => {
      throw new Error("down");
    };
    w.book.generation = down;
    w.book.retire = down;
    w.book.admit = down;
    for (const path of ["/browse/generation", "/browse/retire", "/browse"]) expect((await w.call(path)).status).toBe(503);
    expect(w.log).toEqual([]);
  });
});

describe("Browserbase", () => {
  it("is not configured: a browse that names it is answered before its body's sign-ins are read, and gets none back", async () => {
    const response = await worker.fetch(
      new Request("https://site-shots/browse", { method: "POST", body: JSON.stringify({ provider: "browserbase", owner: OWNER, steps: READ, keep: true, jar: held, profileNew: true }) }),
      {} as never,
    );
    expect(response.status).toBe(501);
    expect(await response.json()).toEqual({ error: "browserbase is not configured" });
  });
});
