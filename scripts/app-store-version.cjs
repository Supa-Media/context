/**
 * The version people see on an iPhone: `version` in `apps/mobile/package.json`, raised by hand for each App Store
 * release (docs/decisions/app-and-console/native-app-shell.md, "A person picks the iPhone version").
 *
 *   node scripts/app-store-version.cjs            prints it
 *   ASC_APP_ID=... node scripts/app-store-version.cjs --unreleased   also fails unless it is above the App Store's
 */

/** The highest version made before this rule, on TestFlight. A phone never offers anything lower. */
const LAST_NUMBERED_BY_RUN = "1.0.18";

/** Above 0 when `a` is newer. Each part is a number, so 1.0.18 is above 1.0.2. */
function compareVersions(a, b) {
  const [x, y] = [a, b].map((version) => version.split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

/** Why this version can't be released, or null. `live` is the App Store's, or null when the app isn't there yet. */
function versionProblem(version, live) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return `"${version}" is not three numbers, like 1.2.0.`;
  if (compareVersions(version, LAST_NUMBERED_BY_RUN) <= 0) {
    return `${version} is not above ${LAST_NUMBERED_BY_RUN}, which TestFlight already has.`;
  }
  if (live && compareVersions(version, live) <= 0) return `${version} is not above ${live}, which is in the App Store.`;
  return null;
}

/** The version in the App Store from Apple's public lookup, or null when it has no such app. */
async function liveVersion(appId, get = fetch) {
  const response = await get(`https://itunes.apple.com/lookup?id=${encodeURIComponent(appId)}`);
  if (!response.ok) throw new Error(`Apple's lookup answered ${response.status}.`);
  const { results } = await response.json();
  return results?.[0]?.version ?? null;
}

async function main() {
  const { version } = require("../apps/mobile/package.json");
  const ask = process.argv.includes("--unreleased");
  const live = ask ? await liveVersion(process.env.ASC_APP_ID) : null;
  // A first release has nothing to compare with, so this is said out loud rather than refused.
  if (ask && !live) console.log("::warning::Apple knows no released app by ASC_APP_ID, so the version wasn't compared with the App Store's.");
  const problem = versionProblem(version, live);
  if (problem) throw new Error(`${problem} Raise "version" in apps/mobile/package.json.`);
  console.log(version);
}

module.exports = { compareVersions, liveVersion, versionProblem };
if (require.main === module) {
  main().catch((error) => {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  });
}
