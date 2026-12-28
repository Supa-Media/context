/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://context.lc/console/@fictional-handle?q=fictional+words&note=fictional-folder/fictional-title.md#fictional-part", "referrer": "https://elsewhere.example/fictional-page?find=fictional"}
 */
/**
 * A page's timing record as the real Sentry SDK builds and sends it, with the app's own options. Only the network
 * is replaced; every handle, path and word is made up.
 */
import { afterEach, beforeAll, describe, expect, jest, test } from "@jest/globals";

process.env.EXPO_PUBLIC_SENTRY_DSN = "https://public@example.invalid/1";
process.env.EXPO_PUBLIC_SENTRY_TRACES_SAMPLE_RATE = "1";
(globalThis as { __DEV__?: boolean }).__DEV__ = false;

jest.mock("../features/offline/store", () => {
  const { memoryStore } = jest.requireActual<typeof import("../features/offline/memory")>("../features/offline/memory");
  const store = memoryStore();
  return { openStore: () => store };
});

type Options = import("@sentry/browser").BrowserOptions;
const browser = require("@sentry/browser") as typeof import("@sentry/browser");
const client = require("../features/observability/client") as typeof import("../features/observability/client");
const prefs = require("../features/observability/preferences") as typeof import("../features/observability/preferences");

/** The parts of an envelope's lines these tests read. */
interface Line {
  type?: string;
  event_id?: string;
  transaction?: string;
  timestamp: number;
  start_timestamp: number;
  request?: unknown;
  exception?: unknown;
  trace?: { transaction?: string };
  contexts: { trace: { trace_id: string } };
  breadcrumbs: Array<{ category?: string; data?: unknown }>;
  spans: Array<{ description: string }>;
}

const MARKER = /fictional/i;
const sent: string[] = [];
/** What the SDK built before our option saw it: shows there was something to keep out. */
const built: string[] = [];
let ours: Options;

beforeAll(async () => {
  client.sentryLoader.load = async () =>
    ({
      ...browser,
      init: (options: Options) => {
        ours = options;
        browser.init({
          ...options,
          beforeSendTransaction: (event, hint) => {
            built.push(JSON.stringify(event));
            return options.beforeSendTransaction!(event, hint);
          },
          transport: (transport) =>
            browser.createTransport(transport, async (request) => {
              sent.push(typeof request.body === "string" ? request.body : new TextDecoder().decode(request.body));
              return { statusCode: 200 };
            }),
        });
      },
    }) as unknown as typeof import("@sentry/react-native");
  await client.initObservability();
});

afterEach(async () => {
  sent.length = 0;
  built.length = 0;
  await prefs.setPreferences({ crashReports: true });
});

async function recordPage(): Promise<void> {
  browser.withScope((scope) => {
    scope.setTag("page", "fictional-tag");
    scope.setExtra("typed", "fictional extra");
    scope.setContext("app", { view_names: ["fictional-view"] });
    scope.addBreadcrumb({ category: "navigation", data: { to: "/console/@fictional-handle?q=fictional" } });
    browser.startSpan(
      { name: "/console/@fictional-handle/fictional-title", op: "navigation", attributes: { "route.url": "/fictional" } },
      () => {
        browser.startSpan({ name: "GET https://mcp.context.lc/fictional-title.md?q=fictional", op: "http.client", attributes: { url: "https://mcp.context.lc/fictional" } }, () => {});
        browser.startSpan({ name: "GET https://files.example/fictional.png", op: "http.client" }, () => {});
        browser.startSpan({ name: "Pressed fictional button", op: "ui.action" }, () => {});
      },
    );
  });
  await browser.flush(2000);
}

const records = () =>
  sent.flatMap((body) => body.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Line)).filter((line) => line.type === "transaction" && line.event_id);

const errors = () =>
  sent.flatMap((body) => body.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Line)).filter((line) => line.exception);

test("an error report keeps the route, and not the page's query or the page before it", async () => {
  browser.withScope((scope) => {
    scope.addBreadcrumb({ category: "navigation", data: { from: "/console?q=fictional", to: "/console/@fictional-handle?q=fictional" } });
    scope.addBreadcrumb({ category: "fetch", data: { method: "GET", status_code: 500, url: "https://mcp.context.lc/fictional-title.md?q=fictional" } });
    browser.captureException(new Error("boom"));
  });
  await browser.flush(2000);
  expect(sent.join("\n")).toMatch(/"boom"/);
  const [error] = errors();
  expect(error!.request).toEqual({ url: "https://context.lc/console/:context", headers: { "User-Agent": expect.any(String) } });
  expect(error!.breadcrumbs.map((crumb: { data?: unknown }) => crumb.data)).toEqual(expect.arrayContaining([
    { from: "/console", to: "/console/:context" },
    { method: "GET", status_code: 500, url: "https://mcp.context.lc/:value" },
  ]));
  expect(JSON.stringify({ ...error, exception: null })).not.toMatch(MARKER);
});

test("an error report keeps that something was pressed, not its label, and no console line", async () => {
  document.body.innerHTML = '<div role="button" aria-label="Open Fictional title" title="Fictional title" id="fictional-id">x</div>';
  document.querySelector("div")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  console.warn("a fictional console line");
  await new Promise((resolve) => setTimeout(resolve, 1100)); // the SDK waits a second before it takes the next press
  browser.startSpan({ name: "/console/@fictional-handle/fictional-title", op: "navigation", attributes: { "route.url": "/fictional" } }, () => {
    browser.withScope((scope) => {
      scope.setTransactionName("/console/@fictional-handle/fictional-title");
      browser.captureException(new Error("boom"));
    });
  });
  await browser.flush(2000);
  const [error] = errors();
  const crumbs: Array<{ category?: string }> = error!.breadcrumbs;
  expect(crumbs.filter((crumb) => crumb.category === "ui.click")).toEqual([{ category: "ui.click", timestamp: expect.any(Number) }]);
  expect(crumbs.some((crumb) => crumb.category === "console")).toBe(false);
  expect(error!.transaction).toBe("/console/:context/:value");
  expect(error!.contexts.trace.trace_id).toEqual(expect.any(String));
  // The envelope's header names the timing that was open.
  const header = sent.flatMap((body) => body.split("\n").slice(0, 1)).map((line) => JSON.parse(line) as Line).find((line) => line.event_id === error!.event_id);
  expect(header!.trace!.transaction).toBe("/console/:context/:value");
  // The stack names this test file's own path and code, so it is left out.
  expect(JSON.stringify({ header, ...error, exception: null })).not.toMatch(MARKER);
});

describe("a page's timing record", () => {
  test("carries the route and the timings, and none of the address or the wording", async () => {
    await recordPage();
    expect(built).toHaveLength(1);
    // The SDK did put the page's address, the page before it and the names in.
    for (const part of [/q=fictional/, /elsewhere\.example\/fictional-page/, /fictional-tag/, /Pressed fictional/]) expect(built[0]).toMatch(part);

    expect(records()).toHaveLength(1);
    // The whole envelope, header included.
    expect(sent.join("\n")).not.toMatch(MARKER);
    expect(sent.join("\n")).not.toMatch(/elsewhere\.example/);
    const [record] = records();
    expect(record!.transaction).toBe("/console/:context/:value");
    expect(record!.request).toEqual({ url: "https://context.lc/console/:context" });
    expect(record!.timestamp).toBeGreaterThanOrEqual(record!.start_timestamp);
    expect(record!.contexts.trace).toMatchObject({ op: "navigation", trace_id: expect.any(String), span_id: expect.any(String) });
    expect(record!.spans.map((span: { description: string }) => span.description).sort()).toEqual([
      "GET https://files.example",
      "GET https://mcp.context.lc/:value",
      "ui.action",
    ]);
    for (const span of record!.spans) {
      expect(span).toMatchObject({ start_timestamp: expect.any(Number), timestamp: expect.any(Number), trace_id: record!.contexts.trace.trace_id });
    }
  });

  test("follows the crash report switch in Settings at the moment it is sent", async () => {
    await prefs.setPreferences({ crashReports: false });
    await recordPage();
    expect(built).toHaveLength(1);
    expect(records()).toEqual([]);

    built.length = 0;
    await prefs.setPreferences({ crashReports: true });
    await recordPage();
    expect(records()).toHaveLength(1);

    // Turned off between the start of a page's timing and its sending.
    sent.length = 0;
    await new Promise<void>((resolve) => {
      browser.startSpanManual({ name: "/console", op: "navigation" }, (span) => {
        void prefs.setPreferences({ crashReports: false }).then(() => { span.end(); resolve(); });
      });
    });
    await browser.flush(2000);
    expect(records()).toEqual([]);
  });

  test("never reaches the option that cleans errors, which is why it has its own", () => {
    expect(ours.beforeSendTransaction).toEqual(expect.any(Function));
    expect(ours.beforeSend).not.toBe(ours.beforeSendTransaction);
  });
});
