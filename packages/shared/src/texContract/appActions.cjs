"use strict";
// Wire declarations shared by the Projects manifest and the CommonJS Tex client.
// No gateway code or transport callbacks in the app's manifest.
const projectActions = [
  { id: "create", permission: "notes.write", mcp: { family: "write", tool: "open_project", carrier: "write_note" } },
  { id: "number", permission: "notes.write", mcp: { family: "manage", tool: "project_ids", tier: "private" } },
];
module.exports = { projectActions };
