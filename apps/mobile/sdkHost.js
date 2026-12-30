const path = require("node:path");

/*
  ── WHAT THE HOST SUPPLIES TO AN APP'S SCREENS ──

  An app package imports its controls from `@context/sdk/...` and never from
  this app. The SDK holds only the contract for these modules; the code is
  ours, and Metro (`metro.config.js`) and jest (`jest.config.js`) both read
  this list to put it there. Without the entry the SDK's own file throws.
*/
const HOST_MODULES = {
  "@context/sdk/screens": path.join(__dirname, "features", "sdk", "screens.ts"),
};

module.exports = { HOST_MODULES };
