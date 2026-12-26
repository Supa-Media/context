/**
 * @jest-environment jsdom
 */
/**
 * What the real React Native PostHog SDK sends, with only the phone's storage, its opening link and the network
 * stubbed. The SDK adds properties of its own, so a made-up event would not cover them. Every handle, path, token
 * and code is made up.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { PostHog } from "posthog-react-native";
import { Linking } from "react-native";

/** By explicit path: a bare import is the web half, which this suite resolves first. */
const { postHogNativeOptions, withCleanQueue } =
  require("../features/observability/runtime.ts") as typeof import("../features/observability/runtime");

const MARKER = /fictional/i;
const LINKS = {
  "a note": "https://context.lc/note/@fictional-handle/fictional-folder/fictional-title.md",
  "a console note": "context://console/@fictional-handle?note=fictional-folder/fictional-title.md",
  "an invite": "https://context.lc/invite/fictional-invite-token",
  "a vault link": "https://context.lc/vault/fictional-vault-token",
  "a sign-in code": "context://signin/fictional-sign-in-token?code=fictional-code",
};

type Sent = { event: string; uuid: string; distinct_id: string; timestamp: string; properties: Record<string, unknown> };
let sent: Sent[] = [];
let files: Record<string, string> = {};
const clients: PostHog[] = [];
const realFetch = globalThis.fetch;

/** The phone's storage: what one start of the app saves, the next one reads. */
const customStorage = {
  getItem: async (key: string) => files[key] ?? null,
  setItem: async (key: string, value: string) => { files[key] = value; },
};

function start(Sdk: typeof PostHog, options: ConstructorParameters<typeof PostHog>[1]) {
  const client = new Sdk("phc_fixture", {
    ...options,
    customStorage,
    customAppProperties: { $app_build: "2", $app_version: "1.0.2" },
    disableCompression: true,
    fetchRetryCount: 0,
    preloadFeatureFlags: false,
  });
  clients.push(client);
  return client;
}
const startApp = () => start(withCleanQueue(PostHog), postHogNativeOptions({ host: "https://telemetry.example" }));

/** Lets the SDK read its storage and the opening link, then sends the queue. */
async function sendAll(client: PostHog) {
  await client.ready();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await client.flush();
  return sent;
}

/** The SDK writes its file 100 ms after a change. */
const saved = () => new Promise((resolve) => setTimeout(resolve, 200));

beforeEach(() => {
  sent = [];
  files = {};
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as { batch?: Sent[] }) : {};
    sent.push(...(body.batch ?? []));
    return { status: 200, ok: true, headers: { get: () => null }, text: async () => "{}", json: async () => ({}) };
  }) as unknown as typeof fetch;
});
afterEach(async () => {
  for (const client of clients.splice(0)) await client.shutdown();
  globalThis.fetch = realFetch;
  jest.restoreAllMocks();
});

const opensWith = (link: string | null) =>
  jest.spyOn(Linking, "getInitialURL").mockImplementation(async () => link as string);

describe.each(Object.entries(LINKS))("the app is opened by %s", (_what, link) => {
  test("and the opening event says that it opened, not from where", async () => {
    opensWith(link);
    const wire = await sendAll(startApp());
    expect(wire.map((event) => event.event)).toEqual(["Application Installed", "Application Opened"]);
    expect(wire[1]!.properties).not.toHaveProperty("url");
    expect(JSON.stringify(wire)).not.toMatch(MARKER);
    // Still a whole event: who, when, and which build.
    expect(wire[1]).toMatchObject({
      uuid: expect.any(String), distinct_id: expect.any(String), timestamp: expect.any(String),
      properties: { $app_build: "2", $app_version: "1.0.2", $session_id: expect.any(String) },
    });
  });

  test("and an opening event an earlier version saved is cleaned before it is sent", async () => {
    opensWith(link);
    const { before_send: _none, ...earlierOptions } = postHogNativeOptions({ host: "https://telemetry.example" });
    const online = globalThis.fetch;
    globalThis.fetch = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    const earlier = start(PostHog, earlierOptions);
    await earlier.ready();
    await saved();
    const phone = { ...files };
    // The SDK's own `url`, saved to the phone as it was: the case is real.
    expect(JSON.stringify(phone)).toMatch(MARKER);

    globalThis.fetch = online;
    files = phone;
    opensWith(null);
    const later = startApp();
    const wire = await sendAll(later);
    expect(wire.filter((event) => event.event === "Application Opened")).toHaveLength(2);
    expect(JSON.stringify(wire)).not.toMatch(MARKER);
    await saved();
    expect(JSON.stringify(files)).not.toMatch(MARKER);
  });
});

test("a damaged saved queue does not make a capture throw", async () => {
  opensWith(null);
  files[".posthog-rn.json"] = JSON.stringify({ version: "v1", content: { queue: [null] } });
  const client = startApp();
  await client.ready();
  // The queue was really read from the phone.
  expect(client.getPersistedProperty<unknown[]>("queue" as never)?.[0]).toBeNull();
  expect(() => client.capture("button_tapped")).not.toThrow();
  client.setPersistedProperty("queue" as never, null);
});

test("person fields and addresses in any other event are not sent, and route names are kept", async () => {
  opensWith(null);
  const client = startApp();
  await client.ready();
  await client.screen("/note/:context/:value");
  client.identify("fixture-user", { $set: { label: "fictional" }, $set_once: { $current_url: LINKS["a note"] } });
  client.setPersonProperties({ label: "fictional" }, { $pathname: "/note/@fictional-handle/fictional.md" });
  client.unsetPersonProperties("fictional_label");
  client.capture("button_tapped", { button: "save", from: LINKS["an invite"], nested: { at: LINKS["a console note"] } });
  const wire = await sendAll(client);
  const names = wire.map((event) => event.event);
  for (const name of ["$screen", "$identify", "$set", "button_tapped"]) expect(names).toContain(name);
  expect(JSON.stringify(wire)).not.toMatch(MARKER);
  for (const event of wire) {
    for (const field of ["$set", "$set_once", "$unset"]) {
      expect(event).not.toHaveProperty([field]);
      expect(event.properties).not.toHaveProperty([field]);
    }
  }
  expect(wire.find((event) => event.event === "$screen")!.properties.$screen_name).toBe("/note/:context/:value");
  expect(wire.find((event) => event.event === "button_tapped")!.properties.button).toBe("save");
  expect(wire.find((event) => event.event === "$identify")!.distinct_id).toBe("fixture-user");
});
