const path = require("node:path");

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
};

module.exports = { HOST_MODULES };
