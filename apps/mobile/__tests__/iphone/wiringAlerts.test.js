/** The extension that puts a sender's picture on an alert, as the app's build gets it. */
const { describe, expect, test } = require("@jest/globals");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const plugin = require("../../plugins/with-context-alerts");

const mobile = path.join(__dirname, "..", "..");
const plist = (file) => require("@expo/plist").default.parse(fs.readFileSync(path.join(mobile, "targets/context-alerts", file), "utf8"));
const config = () => ({ name: "Context", slug: "context", version: "1.0.7", ios: { bundleIdentifier: "lc.context.mobile", buildNumber: "42" } });

/** What the plugin leaves behind, run the way Expo runs it. */
async function built(kind, modResults, platformProjectRoot = os.tmpdir()) {
  const made = plugin(config());
  return (await made.mods.ios[kind]({ ...made, modResults, modRequest: { projectRoot: mobile, platformProjectRoot, nextMod: undefined } })).modResults;
}
function project() {
  const configurations = { A: { buildSettings: { PRODUCT_NAME: '"ContextAlerts"' } }, B: { buildSettings: { PRODUCT_NAME: "Context" } }, A_comment: "Release" };
  const phases = [];
  const targets = {};
  return {
    configurations, phases, targets,
    hash: { project: { objects: {} } },
    pbxNativeTargetSection: () => targets,
    pbxXCBuildConfigurationSection: () => configurations,
    addTarget: (name, kind, folder, bundle) => { targets.T = { name: `"${name}"`, kind, folder, bundle }; return { uuid: "T" }; },
    addBuildPhase: (files, kind) => phases.push([kind, files]),
  };
}

describe("the alerts extension", () => {
  test("is named after the app it is in", () => {
    expect(plugin.identifiers({ ios: { bundleIdentifier: "lc.context.staging" } })).toEqual({ appGroup: "group.lc.context.staging", extensionBundleIdentifier: "lc.context.staging.alerts" });
    expect(() => plugin.identifiers({ ios: {} })).toThrow(/bundleIdentifier/);
  });

  test("is declared once, beside the others", () => {
    const given = { ios: { bundleIdentifier: "lc.context.mobile" }, extra: { eas: { projectId: "p", build: { experimental: { ios: { appExtensions: [{ targetName: "Other" }] } } } } } };
    const ids = plugin.identifiers(given);
    plugin.declareEasExtension(given, ids);
    plugin.declareEasExtension(given, ids);
    expect(given.extra.eas.projectId).toBe("p");
    expect(given.extra.eas.build.experimental.ios.appExtensions).toEqual([
      { targetName: "Other" },
      { targetName: "ContextAlerts", bundleIdentifier: "lc.context.mobile.alerts", entitlements: { "com.apple.security.application-groups": ["group.lc.context.mobile"] } },
    ]);
  });

  test("is one target with its own settings, and the app's own are left alone", () => {
    const xcode = project();
    const ids = plugin.identifiers(config());
    expect(plugin.addAlertsTarget(xcode, ids, { version: "1.0.7", buildNumber: "42" })).toBe("T");
    expect(plugin.addAlertsTarget(xcode, ids, { version: "1.0.7", buildNumber: "42" })).toBe("T");
    expect(xcode.phases).toEqual([["PBXSourcesBuildPhase", ["ContextAlerts/NotificationService.swift"]]]);
    expect(xcode.hash.project.objects).toMatchObject({ PBXTargetDependency: {}, PBXContainerItemProxy: {} });
    expect(xcode.configurations.A.buildSettings).toMatchObject({
      MARKETING_VERSION: '"1.0.7"', CURRENT_PROJECT_VERSION: "42", PRODUCT_BUNDLE_IDENTIFIER: '"lc.context.mobile.alerts"', CONTEXT_APP_GROUP: '"group.lc.context.mobile"', APPLICATION_EXTENSION_API_ONLY: "YES",
    });
    expect(xcode.configurations.B.buildSettings).toEqual({ PRODUCT_NAME: "Context" });
  });

  test("lets iOS draw a sender's picture, and keeps what was already asked for", async () => {
    const rights = await built("entitlements", { "com.apple.security.application-groups": ["group.other"] });
    expect(rights).toEqual({ "com.apple.security.application-groups": ["group.other", "group.lc.context.mobile"], "com.apple.developer.usernotifications.communication": true, "com.apple.developer.usernotifications.time-sensitive": true });
    expect((await built("infoPlist", { NSUserActivityTypes: ["mine", "INSendMessageIntent"] })).NSUserActivityTypes).toEqual(["mine", "INSendMessageIntent"]);
    expect((await built("infoPlist", {})).NSUserActivityTypes).toEqual(["INSendMessageIntent"]);
  });

  test("its files are the ones in the repository, every time", async () => {
    const ios = fs.mkdtempSync(path.join(os.tmpdir(), "context-alerts-"));
    fs.mkdirSync(path.join(ios, "ContextAlerts"));
    fs.writeFileSync(path.join(ios, "ContextAlerts/Old.swift"), "");
    await built("dangerous", {}, ios);
    expect(fs.readdirSync(path.join(ios, "ContextAlerts")).sort()).toEqual(fs.readdirSync(path.join(mobile, "targets/context-alerts")).sort());
    fs.rmSync(ios, { recursive: true });
  });

  test("its plists carry the app's version and group, and the picture's key never goes in an address", () => {
    const info = plist("ContextAlerts-Info.plist");
    expect(info).toMatchObject({ CFBundleName: "$(PRODUCT_NAME)", CFBundleVersion: "$(CURRENT_PROJECT_VERSION)", CFBundleShortVersionString: "$(MARKETING_VERSION)", NSExtension: { NSExtensionPointIdentifier: "com.apple.usernotifications.service" } });
    expect(plist("ContextAlerts.entitlements")).toEqual({ "com.apple.security.application-groups": ["$(CONTEXT_APP_GROUP)"] });
    const swift = fs.readFileSync(path.join(mobile, "targets/context-alerts/NotificationService.swift"), "utf8");
    expect(swift).toContain('forHTTPHeaderField: "Authorization"');
    expect(swift).toContain("serviceExtensionTimeWillExpire");
  });
});
