/**
 * @jest-environment jsdom
 */
/**
 * The shape of an event as the real PostHog SDK builds it. The SDK puts person fields beside `properties`, so a
 * made-up event with everything inside `properties` does not cover them. Only the network is stubbed; every
 * handle, path, token and code is made up.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { PostHog } from "posthog-js";
import type { CaptureResult } from "posthog-js";

jest.mock("../features/observability/preferences", () => ({
  preferences: () => ({ crashReports: true, screenCounts: true, recordings: true }),
  onPreferencesChange: () => {},
}));

import { startPostHog } from "../features/observability/runtime.web";

const SENT_FIELDS = ["event", "properties", "timestamp", "uuid"];
const MARKER = /fictional/i;
/** What the SDK itself puts in `$set_once`, beside `properties`: the address the session began on. */
const SDK_PERSON_FIELDS = {
  $current_url: expect.stringMatching(MARKER),
  $pathname: expect.stringMatching(MARKER),
  $referrer: expect.stringMatching(MARKER),
};
const ADDRESSES = {
  "a note": "/note/@fictional-handle/fictional-folder/fictional-title.md",
  "a console note": "/console/@fictional-handle?note=fictional-folder/fictional-title.md",
  "an invite": "/invite/fictional-invite-token",
  "a vault link": "/vault/fictional-vault-token",
  "a sign-in code": "/signin/fictional-sign-in-token?code=fictional-code",
};

let project = 0;
let apiKey = "";

/** One page load. Loads in a test share the browser's storage; each test has its own project key, so its own storage. */
function load() {
  const posthog = new PostHog();
  const wire: CaptureResult[] = [];
  posthog._send_request = (request) => {
    const data = request.data as unknown;
    for (const item of Array.isArray(data) ? data : [data]) {
      if (item && typeof item === "object" && "event" in item) wire.push(item as CaptureResult);
    }
  };
  const client = startPostHog(posthog, {
    apiKey, host: "https://us.i.posthog.example", replaySampleRate: 0, pageOrigin: "http://localhost", pagePath: location.pathname,
  });
  // What the SDK built, before our filter: shows each case really had something to keep out.
  const built: CaptureResult[] = [];
  const filter = client.config.before_send as (event: CaptureResult | null) => CaptureResult | null;
  client.set_config({ before_send: [(event) => { if (event) built.push({ ...event }); return event; }, filter] });
  return {
    client,
    built,
    /** Leaving the page sends whatever is still queued. */
    leave: () => { window.dispatchEvent(new Event("pagehide")); window.dispatchEvent(new Event("beforeunload")); return wire; },
  };
}

function expectOnlyNeededFields(wire: CaptureResult[], name: string) {
  expect(wire.map((event) => event.event)).toContain(name);
  for (const event of wire) {
    expect(SENT_FIELDS).toEqual(expect.arrayContaining(Object.keys(event)));
    expect(event.uuid).toEqual(expect.any(String));
    expect(event.timestamp).toBeDefined();
    expect(event.properties.token).toBe(apiKey);
    expect(event).not.toHaveProperty(["$set_once", "$current_url"]);
    expect(event).not.toHaveProperty(["$set_once", "$pathname"]);
  }
  expect(JSON.stringify(wire)).not.toMatch(MARKER);
}

const KINDS: Record<string, (client: PostHog) => void> = {
  $opt_in: (client) => client.opt_in_capturing(),
  $screen: (client) => void client.capture("$screen", { $screen_name: "/console" }),
  $pageview: (client) => void client.capture("$pageview", { $screen_name: "/console" }),
  $pageleave: () => {}, // `leave` sends it
  $autocapture: (client) => void client.capture("$autocapture", { $event_type: "click" }),
  $$heatmap: (client) => void client.capture("$$heatmap", { $heatmap_data: {} }),
  $snapshot: (client) => void client.capture("$snapshot", { $snapshot_data: [] }),
  button_tapped: (client) => void client.capture("button_tapped"),
  $exception: (client) => void client.captureException(new Error("Fictional private title")),
};

beforeAll(() => {
  Object.defineProperty(navigator, "userAgent", { configurable: true, value: "Mozilla/5.0 (Macintosh) AppleWebKit/605 Version/19.0 Safari/605" });
  Object.defineProperty(document, "referrer", { configurable: true, value: "https://example.com/fictional-referrer?token=fictional-token" });
});
afterAll(() => {
  delete (navigator as { userAgent?: string }).userAgent;
  delete (document as { referrer?: string }).referrer;
});
beforeEach(() => { apiKey = `phc_fixture_${++project}`; });

describe.each(Object.entries(ADDRESSES))("a signed-in person opens %s", (_what, address) => {
  test.each(Object.entries(KINDS))("and %s is the first event", (name, capture) => {
    history.replaceState(null, "", address);
    load().client.identify("fixture-user");
    const page = load();
    capture(page.client);
    const wire = page.leave();
    expect(page.built[0]?.event).toBe(name);
    expect(page.built[0]?.$set_once).toMatchObject(SDK_PERSON_FIELDS);
    expectOnlyNeededFields(wire, name);
  });

  test("and signs in after other events", () => {
    history.replaceState(null, "", address);
    const page = load();
    page.client.capture("$pageview", { $screen_name: "/console" });
    page.client.identify("fixture-user");
    const wire = page.leave();
    expect(page.built.find((event) => event.event === "$identify")?.$set_once).toMatchObject(SDK_PERSON_FIELDS);
    expectOnlyNeededFields(wire, "$identify");
  });
});

test.each(Object.keys(KINDS))("a first address kept in storage by an older build stays there: %s", (name) => {
  history.replaceState(null, "", "/");
  const earlier = load().client;
  earlier.identify("fixture-user");
  earlier.register({ $initial_person_info: { r: "https://example.com/fictional-referrer", u: `http://localhost${ADDRESSES["a note"]}` } });
  const page = load();
  KINDS[name]!(page.client);
  const wire = page.leave();
  expect(page.built[0]?.$set_once).toMatchObject({ $initial_current_url: expect.stringMatching(MARKER) });
  expectOnlyNeededFields(wire, name);
});

test("person fields passed with a capture are not sent", () => {
  history.replaceState(null, "", "/");
  const page = load();
  page.client.capture("button_tapped", {}, {
    $set: { label: "Fictional title" }, $set_once: { label: "Fictional title" }, $unset: ["fictional_label"],
  });
  const wire = page.leave();
  expect(page.built[0]).toMatchObject({ $set: { label: "Fictional title" }, $unset: ["fictional_label"] });
  expectOnlyNeededFields(wire, "button_tapped");
});
