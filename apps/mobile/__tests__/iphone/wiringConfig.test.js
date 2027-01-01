/** The whole iPhone app as Expo will build it, every plugin run: what it asks for, and what ships inside it. */
const { beforeAll, describe, expect, test } = require("@jest/globals");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const mobile = path.join(__dirname, "..", "..");
const asBuilt = (stage) => {
  const ran = spawnSync("npx", ["expo", "config", "--type", "introspect", "--json"], { cwd: mobile, encoding: "utf8", maxBuffer: 1 << 27, env: { ...process.env, APP_ENV: stage, NODE_ENV: "development" } });
  return JSON.parse(ran.stdout.slice(ran.stdout.indexOf("{")));
};
const INSIDE = { ContextWidgets: "widgets", ContextMessages: "messages", ContextAlerts: "alerts", ContextShare: "share-extension", ContextLive: "ContextLive" };

describe.each([["production", "lc.context.mobile"], ["staging", "lc.context.staging"]])("the %s app", (stage, bundle) => {
  let app;
  beforeAll(() => { app = asBuilt(stage); }, 120_000);
  const group = `group.${bundle}`;

  test("has its five extensions, each in its own app's group and no other", () => {
    expect(app.extra.eas.build.experimental.ios.appExtensions).toEqual(Object.entries(INSIDE).map(([targetName, id]) => ({ targetName, bundleIdentifier: `${bundle}.${id}`, entitlements: { "com.apple.security.application-groups": [group] } })));
    expect(app.ios.entitlements["com.apple.security.application-groups"]).toEqual([group]);
    expect([app.ios.infoPlist.AppGroupIdentifier, app.ios.infoPlist.Voltra_AppGroupIdentifier]).toEqual([group, group]);
    expect(JSON.stringify(app.ios)).not.toContain(stage === "staging" ? "lc.context.mobile" : "lc.context.staging");
  });

  test("says what the microphone is for in full, whichever plugin writes it last", () => {
    expect(app.ios.infoPlist.NSMicrophoneUsageDescription).toMatch(/record your meetings.*sent to our AI provider/);
  });

  test("opens context.lc links only where context.lc is its own", () => {
    expect(app.ios.entitlements["com.apple.developer.associated-domains"]).toEqual(stage === "staging" ? undefined : ["applinks:context.lc"]);
  });

  test("can draw senders and Live Activities, and every older app still gets its updates", () => {
    expect(app.ios.infoPlist.NSUserActivityTypes).toContain("INSendMessageIntent");
    expect(app.ios.infoPlist.NSSupportsLiveActivities).toBe(true);
    expect(app.ios.infoPlist.UIBackgroundModes).toEqual(expect.arrayContaining(["audio", "remote-notification"]));
    expect(app.runtimeVersion).toBe("1.0.0");
  });
});
