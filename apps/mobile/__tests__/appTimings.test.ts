/** @jest-environment jsdom */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

/**
 * How long people wait in the app (`features/observability/timing/`, docs/decisions/observability/app-timings.md).
 *
 * What has to hold: a call is never changed by being timed; one the app gave up on is logged as given up, with how
 * long it was given; nothing typed, no path and no workspace is in a name; nothing is kept with Crash reports off.
 *
 * Sabotage: log `pathname` in place of `pageName(pathname)`, drop the `aborted` check, or drop the preference check
 * in `noteTiming` → a test here fails.
 */
jest.mock("react-native", () => ({ Platform: { OS: "web" }, AppState: { currentState: "active", addEventListener: () => {} } }));
jest.mock("../features/offline/store", () => {
  const { memoryStore } = jest.requireActual<typeof import("../features/offline/memory")>("../features/offline/memory");
  const store = memoryStore();
  return { openStore: () => store };
});

const prefs = require("../features/observability/preferences") as typeof import("../features/observability/preferences");
const queue = require("../features/observability/timing/queue") as typeof import("../features/observability/timing/queue");
const { callName, timeConvex, timeRequests } = require("../features/observability/timing/requests") as typeof import("../features/observability/timing/requests");
const screens = require("../features/observability/timing/screens") as typeof import("../features/observability/timing/screens");
const { sendTimings } = require("../features/observability/timing/useSendTimings") as typeof import("../features/observability/timing/useSendTimings");

const GATEWAY = "https://mcp.example.test";
const answer = (status: number) => ({ status }) as Response;
const settle = () => Promise.resolve().then(() => {});
let stopPresses = () => {};

beforeEach(() => {
  jest.useFakeTimers();
  prefs.resetPreferencesForTests();
  queue.resetTimingsForTests();
  screens.resetScreensForTests();
  document.body.innerHTML = "";
  stopPresses = screens.watchPresses();
});
afterEach(() => {
  stopPresses();
  jest.useRealTimers();
});

describe("calls", () => {
  function scoped(inner: () => Promise<Response>) {
    const scope = { fetch: inner as unknown as typeof fetch };
    timeRequests(`${GATEWAY}/mcp`, scope);
    return scope.fetch;
  }

  test("the caller gets the very promise the call made, and the call is timed by its route", async () => {
    const made = new Promise<Response>((resolve) => setTimeout(() => resolve(answer(200)), 1200));
    const fetch = scoped(() => made);
    expect(fetch(`${GATEWAY}/@nora/files/write`, { method: "POST", body: "{}" })).toBe(made);
    jest.advanceTimersByTime(1200);
    await settle();
    expect(queue.takeTimings(10)).toEqual([{ kind: "call", name: "files/write", end: "ok", ms: 1200 }]);
  });

  test("a mail reply the app gave up on after 8 seconds is logged as one (Dec 24, 2026)", async () => {
    const abort = new AbortController();
    const fetch = scoped(() => new Promise((_, reject) => abort.signal.addEventListener("abort", () => reject(new Error("aborted")))));
    const body = JSON.stringify({ workspaceId: "ws1", reply: { thread: "t_1", text: 'secret plan "close":1' } });
    const sent = fetch(`${GATEWAY}/files/mail`, { method: "POST", body, signal: abort.signal }).catch(() => "gave up");
    jest.advanceTimersByTime(8000);
    abort.abort();
    expect(await sent).toBe("gave up");
    const kept = queue.takeTimings(10);
    expect(kept).toEqual([{ kind: "call", name: "files/mail:reply", end: "stopped", ms: 8000 }]);
    expect(JSON.stringify(kept)).not.toMatch(/secret|ws1|t_1/);
  });

  test("a refusal and a dropped connection are failures", async () => {
    await scoped(async () => answer(503))(`${GATEWAY}/app/search`);
    await scoped(async () => Promise.reject(new TypeError("offline")))(`${GATEWAY}/files/read`).catch(() => {});
    await settle();
    expect(queue.takeTimings(10).map(({ name, end }) => [name, end])).toEqual([["app/search", "failed"], ["files/read", "failed"]]);
  });

  test("only the gateway's listed routes have a name, and typed words never choose it", () => {
    expect(callName(`${GATEWAY}/@nora/projects/secret.md`, undefined, GATEWAY)).toBeNull();
    expect(callName("https://elsewhere.test/files/read", undefined, GATEWAY)).toBeNull();
    expect(callName(`${GATEWAY}.evil.test/files/read`, undefined, GATEWAY)).toBeNull();
    expect(callName(`${GATEWAY}/app/timings`, undefined, GATEWAY)).toBeNull();
    expect(callName(`${GATEWAY}/files/mail`, { body: '{"workspaceId":"w","view":"inbox"}' }, GATEWAY)).toBe("files/mail");
    expect(callName(`${GATEWAY}/collaboration`, { body: JSON.stringify({ path: 'a","update":"b' }) }, GATEWAY)).toBe("collaboration");
    expect(callName(`${GATEWAY}/collaboration`, { body: JSON.stringify({ path: "a", update: "b" }) }, GATEWAY)).toBe("collaboration:save");
  });

  test("a Convex client is timed once, under the function's own name", async () => {
    const { makeFunctionReference } = require("convex/server") as typeof import("convex/server");
    const client = { mutation: async (..._: unknown[]) => "saved", action: async (..._: unknown[]) => Promise.reject(new Error("no")) };
    timeConvex(client);
    timeConvex(client);
    expect(await client.mutation(makeFunctionReference("functions/a:save"), { title: "secret" })).toBe("saved");
    await expect(client.action(makeFunctionReference("functions/a:mint"))).rejects.toThrow("no");
    await settle();
    expect(queue.takeTimings(10)).toEqual([
      { kind: "convex", name: "functions/a:save", end: "ok", ms: 0 },
      { kind: "convex", name: "functions/a:mint", end: "failed", ms: 0 },
    ]);
  });
});

describe("pages and panels", () => {
  const add = (html: string) => document.body.insertAdjacentHTML("beforeend", html);
  const pass = async (ms: number) => {
    for (let gone = 0; gone < ms; gone += 100) {
      jest.advanceTimersByTime(100);
      await settle(); // the observer's own turn
    }
  };
  const launched = async () => {
    screens.pageOpened("/console");
    add("<p>Home</p>");
    await pass(2000);
    queue.takeTimings(10);
  };

  test("a page is timed from the press to its last part, with how far apart its parts came", async () => {
    await launched();
    document.body.click();
    await pass(300);
    screens.pageOpened("/note/@nora/projects/secret plan");
    add('<div data-testid="folder-waiting"></div>');
    await pass(1000);
    document.querySelector("[data-testid]")!.remove();
    add("<p>Rows</p>");
    await pass(700);
    add("<p>Badges</p>");
    await pass(2000);
    const [timing, ...rest] = queue.takeTimings(10);
    expect(rest).toEqual([]);
    expect(timing).toMatchObject({ kind: "open", name: "/note/:context/:value", end: "ok" });
    expect(timing!.ms).toBeGreaterThanOrEqual(1900);
    expect(timing!.ms).toBeLessThanOrEqual(2200);
    expect(timing!.gap).toBeGreaterThanOrEqual(1600);
  });

  test("a page left while it was still loading says so", async () => {
    await launched();
    screens.pageOpened("/tex");
    add("<div aria-busy='true'></div>");
    await pass(4000);
    screens.pageOpened("/console");
    expect(queue.takeTimings(10)).toMatchObject([{ kind: "open", name: "/tex", end: "left" }]);
  });

  test("a page that never stops changing is not logged as a minute's load", async () => {
    await launched();
    screens.pageOpened("/tex");
    for (let i = 0; i < 65; i += 1) {
      add("<i>tick</i>");
      await pass(1000);
    }
    expect(queue.takeTimings(10)[0]!.ms).toBeLessThan(500);
  });

  test("a loading state after a press is timed from the press, and one never told apart is `other`", async () => {
    await launched();
    document.body.click();
    await pass(200);
    add('<div aria-busy="true" aria-label="Loading this chat"></div><div data-testid="tex-nora-loading"></div>');
    await pass(3000);
    document.querySelectorAll("div").forEach((element) => element.remove());
    await pass(1200);
    const kept = queue.takeTimings(10);
    expect(kept.map(({ kind, name, end }) => [kind, name, end])).toEqual([["wait", "mail-chat", "ok"], ["wait", "other", "ok"]]);
    expect(kept[0]!.ms).toBeGreaterThanOrEqual(3100);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("a loading state that never ends is said once, and the looking stops", async () => {
    await launched();
    document.body.click();
    add("<div aria-busy='true'></div>");
    await pass(130_000);
    expect(queue.takeTimings(10)).toMatchObject([{ kind: "wait", name: "other", end: "stopped" }]);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe("keeping and sending", () => {
  const one = { kind: "call", name: "files/read", end: "ok" } as const;

  test("nothing is kept with Crash reports off, what was held included", async () => {
    queue.noteTiming(one, queue.now());
    await prefs.setPreferences({ crashReports: false });
    expect(queue.takeTimings(10)).toEqual([]);
    queue.noteTiming(one, queue.now());
    await prefs.setPreferences({ crashReports: true });
    expect(queue.takeTimings(10)).toEqual([]);
  });

  test("a wait the app spent out of sight is not kept", () => {
    queue.watchHidden();
    const at = queue.now();
    jest.advanceTimersByTime(50);
    document.dispatchEvent(new Event("visibilitychange"));
    jest.advanceTimersByTime(50);
    queue.noteTiming(one, at);
    expect(queue.takeTimings(10)).toEqual([]);
  });

  test("no grant, no send; a server that is down gets them again; a refusal drops them", async () => {
    queue.noteTiming(one, queue.now());
    const send = jest.fn(async () => answer(503));
    await sendTimings("u", null, send as unknown as typeof fetch);
    expect(send).not.toHaveBeenCalled();
    await sendTimings("u", "t", send as unknown as typeof fetch);
    send.mockResolvedValue(answer(400));
    await sendTimings("u", "t", send as unknown as typeof fetch);
    expect(send).toHaveBeenCalledTimes(2);
    expect(queue.takeTimings(10)).toEqual([]);
  });

  test("a busy minute is all sent at once, at most 100 to a request, and kept whole when nothing can be reached", async () => {
    for (let i = 0; i < 250; i += 1) queue.noteTiming(one, queue.now());
    const down = jest.fn(() => {
      throw new TypeError("Failed to fetch");
    });
    await sendTimings("u", "t", down as unknown as typeof fetch);
    expect(down).toHaveBeenCalledTimes(3);
    const send = jest.fn(async (_url: string, _init: { body: string }) => answer(200));
    const sending = sendTimings("u", "t", send as unknown as typeof fetch);
    expect(send.mock.calls.map(([, init]) => JSON.parse(init.body).timings.length)).toEqual([100, 100, 50]);
    await sending;
    expect(queue.takeTimings(10)).toEqual([]);
  });
});
