/** Every extension carries the app's own build number: App Store Connect refuses one that doesn't. */
const plist = require("@expo/plist").default;
const { correct, versionedPlist } = require("../../plugins/with-extension-versions");

const project = (...names) => {
  const section = Object.fromEntries(names.map((name, i) => [`C${i}`, { buildSettings: { PRODUCT_BUNDLE_IDENTIFIER: `"lc.context.mobile${name}"`, GENERATE_INFOPLIST_FILE: "YES" } }]));
  return { section, pbxXCBuildConfigurationSection: () => ({ ...section, C0_comment: "Release" }) };
};

test("the share extension uses its own plist, and both generated ones stay inside the app", () => {
  const made = project(".share-extension", ".ContextLive", "");
  correct(made);
  expect(Object.values(made.section).map(({ buildSettings: s }) => [s.GENERATE_INFOPLIST_FILE, s.SKIP_INSTALL])).toEqual([["NO", "YES"], ["YES", "YES"], ["YES", undefined]]);
});

test("a target that isn't there is said, not skipped", () => {
  expect(() => correct(project(".ContextLive"))).toThrow("ContextShare");
  expect(() => correct(project(".share-extension"))).toThrow("ContextLive");
});

test("the plist takes the version the build gives it and keeps the rest", () => {
  const made = plist.parse(versionedPlist(plist.build({ CFBundleName: "Context", NSExtension: { NSExtensionPointIdentifier: "com.apple.share-services" } })));
  expect(made).toEqual({
    CFBundleName: "Context", NSExtension: { NSExtensionPointIdentifier: "com.apple.share-services" },
    CFBundleShortVersionString: "$(MARKETING_VERSION)", CFBundleVersion: "$(CURRENT_PROJECT_VERSION)",
  });
});

test("it is listed before the plugins it corrects", () => {
  const names = require("../../app.config.js")({ config: {} }).plugins.map((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin));
  const at = names.indexOf("./plugins/with-extension-versions");
  expect(at).toBeGreaterThan(-1);
  expect(at).toBeLessThan(names.indexOf("expo-share-intent"));
  expect(at).toBeLessThan(names.indexOf("@use-voltra/ios-client"));
});
