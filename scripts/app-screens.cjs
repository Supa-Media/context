/**
 * Where apps keep their screens: every `packages/<app>/screens`, from the root of the repository. A check that reads the
 * console's source for a rule reads these too, so code moved into an app can't leave the rule behind, and a new app needs
 * no line anywhere (docs/decisions/app-and-console/app-screens.md). The SDK's own `screens` is the contract, not a page.
 */
const { existsSync, readdirSync } = require("node:fs");
const { join } = require("node:path");

const packages = join(__dirname, "../packages");
exports.APP_SCREENS = readdirSync(packages)
  .filter((name) => name !== "sdk" && existsSync(join(packages, name, "screens")))
  .map((name) => `packages/${name}/screens`);
