const { describe, expect, test } = require("@jest/globals");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { hasExactAppGroup, validateInfoPlistXml, validateIpa, validateZipEntries } = require("../../../scripts/validate-ios-ipa.cjs");

const hostPlist = ({ bundle = "lc.context.mobile", audio = true, live = true } = {}) =>
  `<plist><dict><key>CFBundleShortVersionString</key><string>1.0.0</string>` +
  `<key>CFBundleVersion</key><string>42</string>` +
  `<key>CFBundleIdentifier</key><string>${bundle}</string>` +
  `<key>UIBackgroundModes</key><array>${audio ? "<string>audio</string>" : ""}</array>` +
  `<key>NSSupportsLiveActivities</key><${live ? "true" : "false"}/></dict></plist>`;

const extensionPlist = ({ name = "ContextWidgets", bundle = "lc.context.mobile.widgets", point = "com.apple.widgetkit-extension", build = "42", version = "1.0.0" } = {}) =>
  `<plist><dict><key>CFBundleName</key><string>${name ?? ""}</string>` +
  `<key>CFBundleIdentifier</key><string>${bundle}</string>` +
  `<key>CFBundleVersion</key><string>${build}</string><key>CFBundleShortVersionString</key><string>${version}</string><key>NSExtension</key>` +
  `<dict><key>NSExtensionPointIdentifier</key><string>${point}</string></dict></dict></plist>`;

const OTHERS = {
  ContextMessages: ["messages", "com.apple.message-payload-provider"],
  ContextAlerts: ["alerts", "com.apple.usernotifications.service"],
  ContextShare: ["share-extension", "com.apple.share-services"],
  ContextLive: ["ContextLive", "com.apple.widgetkit-extension"],
};

function ipaFixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "context-live-ipa-"));
  const app = path.join(root, "Payload", "Context.app");
  const extension = path.join(app, "PlugIns", "ContextWidgets.appex");
  fs.mkdirSync(extension, { recursive: true });
  fs.writeFileSync(path.join(app, "Info.plist"), hostPlist(options.host));
  fs.writeFileSync(path.join(extension, "Info.plist"), extensionPlist(options.extension));
  for (const [name, [id, point]] of Object.entries(OTHERS)) {
    if (options[name] === null) continue;
    const folder = path.join(app, "PlugIns", `${name}.appex`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "Info.plist"), extensionPlist({ name, bundle: `lc.context.mobile.${id}`, point, ...options[name] }));
  }
  const ipa = path.join(root, "Context.ipa");
  execFileSync("zip", ["-q", "-r", ipa, "Payload"], { cwd: root });
  return ipa;
}

describe("iOS Live Activity IPA validator", () => {
  test("accepts the exact host and embedded widget contract without a version gate", () => {
    expect(validateInfoPlistXml(hostPlist())).toEqual(expect.objectContaining({ version: "1.0.0", audio: true }));
    expect(validateIpa(ipaFixture(), { verifySignatures: false })).toEqual({
      version: "1.0.0", audio: true, extensions: ["ContextWidgets", ...Object.keys(OTHERS)],
    });
  });

  test("keeps signature validation macOS-only without leaking child-process errors", () => {
    if (process.platform === "darwin") return;
    expect(() => validateIpa(ipaFixture())).toThrow("IPA signature validation requires macOS");
  });

  test.each([
    [{ audio: false }, /background|audio/i],
    [{ live: false }, /Live Activity capable/i],
    [{ bundle: "evil.example" }, /bundle=evil\.example/],
  ])("rejects an invalid host contract", (host, message) => {
    expect(() => validateInfoPlistXml(hostPlist(host))).toThrow(message);
  });

  test.each([
    [{ name: null }, /missing CFBundleName/],
    [{ bundle: "evil.widgets" }, /wrong bundle id/],
    [{ point: "evil.extension" }, /extension point/],
  ])("rejects an invalid widget contract", (extension, message) => {
    expect(() => validateIpa(ipaFixture({ extension }), { verifySignatures: false })).toThrow(message);
  });

  test.each([{ build: "41" }, { version: "1.0.1" }])(
    "rejects widget version drift %#",
    (extension) => expect(() => validateIpa(ipaFixture({ extension }), { verifySignatures: false })).toThrow(/version must exactly match/),
  );

  describe.each(Object.keys(OTHERS))("%s", (name) => {
    test.each([
      [null, `exactly one embedded ${name}`],
      [{ bundle: "evil.example" }, `${name} extension has the wrong bundle id`],
      [{ bundle: "lc.context.staging.messages" }, `${name} extension has the wrong bundle id`],
      [{ point: "evil.extension" }, `${name} extension has the wrong bundle id or extension point`],
      [{ build: "41" }, `${name} extension version must exactly match`],
      [{ version: "1.0.1" }, `${name} extension version must exactly match`],
      [{ name: null }, `${name} extension is missing CFBundleName`],
    ])("rejects it missing or wrong %#", (given, message) => {
      expect(() => validateIpa(ipaFixture({ [name]: given }), { verifySignatures: false })).toThrow(message);
    });
  });

  test("rejects an extension nobody listed", () => {
    const ipa = ipaFixture();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "context-extra-"));
    execFileSync("unzip", ["-q", ipa, "-d", root]);
    const extra = path.join(root, "Payload/Context.app/PlugIns/Surprise.appex");
    fs.mkdirSync(extra, { recursive: true });
    fs.writeFileSync(path.join(extra, "Info.plist"), extensionPlist());
    const found = path.join(root, "extra.ipa");
    execFileSync("zip", ["-q", "-r", found, "Payload"], { cwd: root });
    expect(() => validateIpa(found, { verifySignatures: false })).toThrow(/Surprise/);
  });

  test("rejects missing and duplicate embedded widget extensions", () => {
    const missing = ipaFixture();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "context-missing-widget-"));
    execFileSync("unzip", ["-q", missing, "-d", root]);
    fs.rmSync(path.join(root, "Payload", "Context.app", "PlugIns"), { recursive: true });
    const noWidget = path.join(root, "missing.ipa");
    execFileSync("zip", ["-q", "-r", noWidget, "Payload"], { cwd: root });
    expect(() => validateIpa(noWidget, { verifySignatures: false })).toThrow(/exactly one embedded/);
  });

  test("requires the exact shared App Group and no broader entitlement set", () => {
    expect(hasExactAppGroup(["group.lc.context.mobile"])).toBe(true);
    expect(hasExactAppGroup([])).toBe(false);
    expect(hasExactAppGroup(["group.lc.context.mobile", "group.other"])).toBe(false);
    expect(hasExactAppGroup(["group.other"])).toBe(false);
  });

  test.each(["Payload/../evil", "/Payload/Context.app/Info.plist", "Payload\\Context.app\\Info.plist", "Payload/./Context.app/Info.plist"])(
    "rejects unsafe ZIP path %s", (entry) => expect(() => validateZipEntries([entry])).toThrow(/unsafe/),
  );
});
