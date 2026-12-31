"use strict";
// Tex and the gateway translate from the same action declarations. The
// carrier only changes the wire shape, never the scope or the target gate.
const { apps } = require("./apps/index.cjs");

function appRoutes(family) {
  const entries = [];
  for (const { actions, wire } of apps) {
    for (const { id, mcp } of actions) {
      if (mcp?.family !== family) continue;
      const route = wire[id];
      if (!route?.summary || typeof route.take !== "function") throw new Error("Missing app route " + id);
      entries.push([mcp.tool, { tool: mcp.carrier ?? mcp.tool, ...route }]);
    }
  }
  return Object.fromEntries(entries);
}
module.exports = { appRoutes };
