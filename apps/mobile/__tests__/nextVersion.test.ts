/**
 * @jest-environment jsdom
 */

/**
 * An open page saves the next version's code.
 *
 * Sabotage: fetching what is held fails "what this device holds is not
 * downloaded again"; taking any `src` fails "only build output"; dropping the
 * `controller` check fails "a page no worker answers for downloads nothing";
 * never dropping fails "a version nobody opened goes when a newer one is here".
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { codeNamedBy, keepNextVersionReady, LOOK_EVERY_MS, saveNextVersion } from "../features/offline/nextVersion.web";

const PAGE = `<!doctype html><link rel="icon" href="/favicon.ico"><link rel="stylesheet" href="/_expo/static/css/web-aa.css">
<script src="https://elsewhere.example/_expo/static/js/x.js"></script><script src="/_expo/static/js/web/../../../api/me.js"></script>
<script src="/_expo/static/js/web/__common-bb.js" defer></script><script src="/_expo/static/js/web/entry-cc.js" defer></script>`;
const CODE = ["/_expo/static/css/web-aa.css", "/_expo/static/js/web/__common-bb.js", "/_expo/static/js/web/entry-cc.js"];

const answer = (body: string, type: string, ok = true) =>
  ({ ok, headers: { get: () => type }, text: async () => body, arrayBuffer: async () => new ArrayBuffer(0) }) as unknown as Response;
const server = (page = answer(PAGE, "text/html; charset=utf-8")) =>
  jest.fn(async (path: string, _init?: RequestInit) => (path === "/console" ? page : answer("", "text/javascript")));
const drop = async () => {};
const nothingHeld = { held: async () => false, drop };

describe("one look", () => {
  test("only build output, from this origin, is named", () => {
    expect(codeNamedBy(PAGE)).toEqual(CODE);
  });

  test("fetches the new version's code, as nobody in particular", async () => {
    const fetch = server();
    expect(await saveNextVersion({ fetch, ...nothingHeld })).toEqual(CODE);
    for (const [, init] of fetch.mock.calls) expect(init?.credentials).toBe("omit");
  });

  test("what this device holds is not downloaded again", async () => {
    const fetch = server();
    expect(await saveNextVersion({ fetch, held: async (path) => path !== CODE[2], drop })).toEqual([CODE[2]]);
    expect(fetch.mock.calls.map(([path]) => path)).toEqual(["/console", CODE[2]]);
  });

  test("a failed answer, one that is not a page, or no network fetches nothing and says nothing", async () => {
    for (const page of [answer(PAGE, "text/html", false), answer(PAGE, "application/json")]) {
      const fetch = server(page);
      expect(await saveNextVersion({ fetch, ...nothingHeld })).toEqual([]);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
    expect(await saveNextVersion({ fetch: async () => Promise.reject(new Error("offline")), ...nothingHeld })).toEqual([]);
  });

  test("a version nobody opened goes when a newer one is here, and not before", async () => {
    const old = ["/_expo/static/js/web/entry-old.js", CODE[1]!];
    const dropped: string[] = [];
    const ports = { held: async (path: string) => path === CODE[1], drop: async (path: string) => void dropped.push(path) };
    // The newer one's code does not arrive: the older stays.
    const broken = jest.fn(async (path: string, _init?: RequestInit) => (path === "/console" ? answer(PAGE, "text/html") : answer("", "", false)));
    expect(await saveNextVersion({ fetch: broken, ...ports }, old)).toEqual(old);
    expect(dropped).toEqual([]);
    expect(await saveNextVersion({ fetch: server(), ...ports }, old)).toEqual([CODE[1], CODE[0], CODE[2]]);
    expect(dropped).toEqual([old[0]]);
  });
});

describe("while the page is open", () => {
  const fetch = jest.fn(async (_path: string) => answer("", "text/html"));
  const worker = { controller: {} as object | null };
  beforeEach(() => {
    jest.useFakeTimers();
    fetch.mockClear();
    worker.controller = {};
    Object.defineProperty(navigator, "serviceWorker", { value: worker, configurable: true });
    Object.defineProperty(window, "caches", { value: { match: async () => undefined }, configurable: true });
    Object.defineProperty(window, "fetch", { value: fetch, configurable: true });
  });
  afterEach(() => void jest.useRealTimers());

  test("it looks every half hour, not at launch, and stops when told", async () => {
    const stop = keepNextVersionReady();
    expect(fetch).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(LOOK_EVERY_MS * 2);
    expect(fetch).toHaveBeenCalledTimes(2);
    stop();
    jest.advanceTimersByTime(LOOK_EVERY_MS * 2);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test("a page no worker answers for downloads nothing", () => {
    worker.controller = null;
    const stop = keepNextVersionReady();
    jest.advanceTimersByTime(LOOK_EVERY_MS);
    expect(fetch).not.toHaveBeenCalled();
    stop();
  });
});
