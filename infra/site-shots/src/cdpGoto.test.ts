/**
 * What makes `goto` fail: the page's own request, never an image, tracker or
 * frame inside a page that loaded (SUPA-134).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AttachedPage, type CdpTransport, cdpPage } from "./cdp";

const BLOCKED = "net::ERR_BLOCKED_BY_NETWORK_POLICY";
const PAGE = "https://tickets.example/";
type Emit = (method: string, params: Record<string, unknown>) => void;

interface Load {
  /** What the browser says while the page loads, before `Page.navigate` answers. */
  during?: (emit: Emit) => void;
  /** The same, after it answers. */
  after?: (emit: Emit) => void;
  errorText?: string;
  loaderId?: string;
  href?: string;
  status?: number;
}

/** A browser whose main frame is "main" and whose loads go as told, in order. */
async function browser(...loads: Load[]) {
  const listeners = new Map<string, Array<(params: unknown) => void>>();
  const emit: Emit = (method, params) => listeners.get(method)?.forEach((listener) => listener(params));
  let load: Load = {};
  const cdp: CdpTransport = {
    send: async () => ({}) as never,
    on: (method, listener) => void listeners.set(method, [...(listeners.get(method) ?? []), listener]),
    close() {},
  };
  const attached: AttachedPage = {
    async send<T>(method: string) {
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main" } } } as T;
      if (method !== "Page.navigate") return {} as T;
      load = loads.shift() ?? {};
      load.during?.(emit);
      return { frameId: "main", loaderId: load.loaderId ?? "L1", errorText: load.errorText } as T;
    },
    evaluate: async <T>(source: string) => (source === "location.href" ? (load.href ?? PAGE) : (load.status ?? 200)) as T,
    settle: async () => load.after?.(emit),
  };
  const page = await cdpPage(cdp, attached);
  return () => page.goto(PAGE, { timeout: 1000, waitUntil: "load" } as Parameters<typeof page.goto>[1]);
}

const sent = (emit: Emit, requestId: string, type = "Document", frameId = "main") => emit("Network.requestWillBeSent", { requestId, type, frameId });
const failed = (emit: Emit, requestId: string, type = "Document", errorText = BLOCKED) => emit("Network.loadingFailed", { requestId, type, errorText });

let lines: string[] = [];
beforeEach(() => {
  lines = [];
  vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));
});
afterEach(() => void vi.restoreAllMocks());
const logged = () => lines.map((line) => JSON.parse(line));

describe("goto and a request that failed", () => {
  it("opens a 200 page whose image was blocked, and logs the image without its address", async () => {
    const goto = await browser({
      during: (emit) => sent(emit, "L1"),
      after: (emit) => {
        sent(emit, "9.1", "Image");
        failed(emit, "9.1", "Image");
        failed(emit, "9.2", "Image");
      },
    });
    await expect(goto()).resolves.toBeUndefined();
    expect(logged()).toEqual([{ event: "site_shots_request_blocked", error: BLOCKED, type: "Image", page: false, count: 2 }]);
  });

  it("opens a page whose embedded frame was blocked, though that is a Document too", async () => {
    const goto = await browser({
      after: (emit) => {
        sent(emit, "F1", "Document", "advert");
        failed(emit, "F1");
      },
    });
    await expect(goto()).resolves.toBeUndefined();
    expect(logged()).toMatchObject([{ type: "Document", page: false }]);
  });

  it("does not take an image's tunnel error for a proxy that is down", async () => {
    const goto = await browser({ after: (emit) => failed(emit, "9.1", "Image", "net::ERR_TUNNEL_CONNECTION_FAILED") });
    await expect(goto()).resolves.toBeUndefined();
    expect(logged()).toEqual([]);
  });

  it.each([
    ["heard as an event", (emit: Emit) => failed(emit, "L1")],
    ["only answered by Page.navigate", () => undefined],
  ])("fails a page that was itself blocked, %s, and logs it once", async (_, during) => {
    const goto = await browser({ during, errorText: BLOCKED, href: "chrome-error://chromewebdata/", status: 0 });
    await expect(goto()).rejects.toThrow(BLOCKED);
    expect(logged()).toEqual([{ event: "site_shots_request_blocked", error: BLOCKED, type: "Document", page: true, count: 1 }]);
  });

  it("fails on the load's own id when Page.navigate named no error", async () => {
    const goto = await browser({ after: (emit) => failed(emit, "L1") });
    await expect(goto()).rejects.toThrow(BLOCKED);
  });
});

describe("goto and a redirect", () => {
  it("fails when the redirect's target is blocked: an HTTP redirect keeps the request id", async () => {
    const goto = await browser({
      during: (emit) => {
        sent(emit, "L1");
        sent(emit, "L1");
        failed(emit, "L1");
      },
      errorText: BLOCKED,
      href: "chrome-error://chromewebdata/",
      status: 0,
    });
    await expect(goto()).rejects.toThrow(BLOCKED);
  });

  it("names the error when the page sends itself to a blocked one, which is a new request", async () => {
    const goto = await browser({
      after: (emit) => {
        sent(emit, "L2");
        failed(emit, "L2");
      },
      href: "chrome-error://chromewebdata/",
      status: 0,
    });
    await expect(goto()).rejects.toThrow(BLOCKED);
    expect(logged()).toMatchObject([{ type: "Document", page: true }]);
  });

  it("opens a redirect that landed, with its first document aborted and an image blocked", async () => {
    const goto = await browser({
      during: (emit) => sent(emit, "L1"),
      errorText: "net::ERR_ABORTED",
      after: (emit) => {
        failed(emit, "L1", "Document", "net::ERR_ABORTED");
        sent(emit, "L2");
        failed(emit, "9.1", "Image");
      },
    });
    await expect(goto()).resolves.toBeUndefined();
  });
});

it("a later goto on the same connection logs its blocked requests once", async () => {
  const goto = await browser({}, { loaderId: "L2", after: (emit) => failed(emit, "9.1", "Image") });
  await goto();
  await goto();
  expect(logged()).toHaveLength(1);
});
