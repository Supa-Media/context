/**
 * @jest-environment jsdom
 */
/**
 * Everything the real PostHog SDK asks the network for, not only events: `before_send` sees events and nothing else.
 * Only the network is stubbed; every handle, path and title is made up.
 */
import { afterAll, beforeAll, beforeEach, expect, jest, test } from "@jest/globals";
import { PostHog } from "posthog-js";

jest.mock("../features/observability/preferences", () => ({
  preferences: () => ({ crashReports: true, screenCounts: true, recordings: true }),
  onPreferencesChange: () => {},
}));

import { cleanPostHogProperties, startPostHog } from "../features/observability/runtime.web";

const MARKER = /fictional/i;
const ADDRESS = "http://localhost/note/@fictional-handle/fictional-folder/fictional-title.md";
const settings = window as unknown as { _POSTHOG_REMOTE_CONFIG?: Record<string, { config: object; siteApps: [] }> };

let project = 0;
let apiKey = "";

/** One page load, with every request the SDK hands to its transport. */
function load() {
  const posthog = new PostHog();
  const requests: { url: string; data?: unknown }[] = [];
  posthog._send_request = (request) => void requests.push({ url: request.url, data: request.data });
  const client = startPostHog(posthog, {
    apiKey, host: "https://us.i.posthog.example", replaySampleRate: 0, pageOrigin: "http://localhost", pagePath: location.pathname,
  });
  return { client, requests };
}

/** The first address, as an older build left it in the browser's storage. */
function keepFirstAddress() {
  const earlier = load().client;
  earlier.identify("fixture-user");
  earlier.register({ $initial_person_info: { r: "https://example.com/fictional-referrer", u: ADDRESS } });
}

/** Longer than the SDK waits before it asks for flags (5 ms). */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

beforeAll(() => {
  Object.defineProperty(navigator, "userAgent", { configurable: true, value: "Mozilla/5.0 (Macintosh) AppleWebKit/605 Version/19.0 Safari/605" });
});
afterAll(() => {
  delete (navigator as { userAgent?: string }).userAgent;
  delete settings._POSTHOG_REMOTE_CONFIG;
});
beforeEach(() => {
  apiKey = `phc_fixture_requests_${++project}`;
  delete settings._POSTHOG_REMOTE_CONFIG;
  document.head.innerHTML = "";
  document.title = "Fictional page title";
  history.replaceState(null, "", "/");
});

test("no request carries a first address kept in storage, whatever starts it", async () => {
  keepFirstAddress();
  // The project's settings say it has flags, which is what makes the SDK ask for them on load.
  settings._POSTHOG_REMOTE_CONFIG = { [apiKey]: { config: { hasFeatureFlags: true }, siteApps: [] } };
  const { client, requests } = load();
  await settle();
  client.capture("$pageview", { $screen_name: "/console" }, { send_instantly: true });
  client.identify("another-fixture-user");
  client.setPersonProperties({ plan: "fixture" });
  client.reloadFeatureFlags();
  client.reset();
  await settle();
  window.dispatchEvent(new Event("pagehide"));
  window.dispatchEvent(new Event("beforeunload"));
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.map((request) => request.url).filter((url) => url.includes("/flags"))).toEqual([]);
  expect(JSON.stringify(requests)).not.toMatch(MARKER);
});

test("the project's settings still load: recording and heatmaps read them", async () => {
  keepFirstAddress();
  document.head.innerHTML = "<script></script>"; // The SDK adds its own script beside an existing one.
  const { requests } = load();
  await settle();
  const scripts = [...document.querySelectorAll("script")].map((script) => script.src);
  expect(scripts).toContainEqual(expect.stringContaining(`/array/${apiKey}/config.js`));
  expect(requests.map((request) => request.url).filter((url) => url.includes("/flags"))).toEqual([]);
});

test("a page view is sent without the page's title", () => {
  const { client, requests } = load();
  client.capture("$pageview", { $screen_name: "/console" }, { send_instantly: true });
  const sent = JSON.stringify(requests);
  expect(sent).toContain('"$screen_name":"/console"');
  expect(sent).not.toMatch(MARKER);
  expect(cleanPostHogProperties({ title: "Fictional title", $screen_name: "/console" }, apiKey, "$pageview")).toEqual({
    $screen_name: "/console", token: apiKey,
  });
});

test("campaign tags, click ids and search words are not sent, nor is the rest of the query", () => {
  Object.defineProperty(document, "referrer", { configurable: true, value: "https://www.google.com/search?q=fictional+words" });
  history.replaceState(null, "", "/?utm_source=fictional-source&gclid=fictional-click&other=fictional");
  try {
    load().client.identify("fixture-user");
    const { client, requests } = load();
    for (const name of ["$screen", "$pageview", "button_tapped"]) client.capture(name, { $screen_name: "/" }, { send_instantly: true });
    client.captureException(new Error("fixture"));
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("beforeunload"));
    expect(requests.length).toBeGreaterThan(3);
    expect(JSON.stringify(requests)).not.toMatch(MARKER);
    expect(JSON.stringify(requests)).not.toMatch(/utm_|gclid|ph_keyword/);
  } finally {
    delete (document as { referrer?: string }).referrer;
  }
});
