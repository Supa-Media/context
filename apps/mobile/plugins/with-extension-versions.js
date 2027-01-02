const fs = require("node:fs");
const path = require("node:path");
const plist = require("@expo/plist").default;
const { withXcodeProject } = require("@expo/config-plugins");

const SHARE = "ContextShare";
const LIVE = "ContextLive";
/** Each one's bundle id after the app's. Voltra names its product `$(TARGET_NAME)`, so a name can't be looked for. */
const ENDS = { ".share-extension": SHARE, ".ContextLive": LIVE };

/**
 * Puts right the two extensions other packages generate, so an archive of them can be submitted.
 *
 * `expo-share-intent` lets Xcode make its plist from build settings filled in before EAS knew the build number, so
 * every build would carry number 1, and App Store Connect refuses an extension whose version isn't the app's. EAS
 * writes the number into each target's plist, which only counts when Xcode uses that file.
 *
 * `SKIP_INSTALL` keeps an extension inside the app and out of the archive's own products. Voltra leaves it unset.
 */
function correct(project) {
  const found = new Set();
  for (const [key, configuration] of Object.entries(project.pbxXCBuildConfigurationSection())) {
    if (key.endsWith("_comment") || typeof configuration !== "object") continue;
    const settings = configuration.buildSettings;
    const id = String(settings?.PRODUCT_BUNDLE_IDENTIFIER).replaceAll('"', "");
    const name = Object.entries(ENDS).find(([end]) => id.endsWith(end))?.[1];
    if (name === undefined) continue;
    if (name === SHARE) settings.GENERATE_INFOPLIST_FILE = "NO";
    settings.SKIP_INSTALL = "YES";
    found.add(name);
  }
  for (const name of [SHARE, LIVE]) {
    if (!found.has(name)) throw new Error(`with-extension-versions found no ${name} target. List it before the plugin that makes it.`);
  }
}

function versionedPlist(xml) {
  return plist.build({
    ...plist.parse(xml),
    CFBundleShortVersionString: "$(MARKETING_VERSION)",
    CFBundleVersion: "$(CURRENT_PROJECT_VERSION)",
  });
}

/** Listed before the plugins it corrects: the last plugin listed changes the project first. */
module.exports = (config) =>
  withXcodeProject(config, (result) => {
    correct(result.modResults);
    const file = path.join(result.modRequest.platformProjectRoot, SHARE, "ShareExtension-Info.plist");
    fs.writeFileSync(file, versionedPlist(fs.readFileSync(file, "utf8")));
    return result;
  });
module.exports.correct = correct;
module.exports.versionedPlist = versionedPlist;
