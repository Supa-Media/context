const { readdirSync } = require("node:fs");
const path = require("node:path");

const hosts = path.join(__dirname, "features", "console", "appHosts");
/** An app too big for the SDK's contract alone names the rest of what it needs in `packages/<app>/host`, and a file here supplies each. */
const appHosts = readdirSync(hosts, { withFileTypes: true }).filter((each) => each.isDirectory()).map((each) => each.name);

/*
  ── WHAT THE HOST SUPPLIES TO AN APP'S SCREENS ──

  An app package imports its controls from `@context/sdk/...` and never from
  this app. The SDK holds only the contract for these modules; the code is
  ours, and everything that builds the console reads this list to put it
  there: Metro (`metro.config.js`), jest (`jest.config.js`) and the Mac app's
  on-device console (`engine/local/console/build.cjs`). A builder without it
  gets the SDK's own file, which has no exports and throws.
*/
const HOST_MODULES = {
  "@context/sdk/folder": path.join(__dirname, "features", "sdk", "folder.ts"),
  "@context/sdk/folder/parts": path.join(__dirname, "features", "sdk", "folderParts.ts"),
  "@context/sdk/screens": path.join(__dirname, "features", "sdk", "screens.ts"),
  ...Object.fromEntries(appHosts.flatMap((app) => readdirSync(path.join(hosts, app)).filter((file) => file.endsWith(".ts")).map((file) => [`@context/${app}/host/${file.slice(0, -3)}`, path.join(hosts, app, file)]))),
};

module.exports = { HOST_MODULES };
