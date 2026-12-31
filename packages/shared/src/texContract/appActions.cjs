"use strict";
// Wire declarations shared by the Projects manifest and the CommonJS Tex client.
// No gateway code or transport callbacks in the app's manifest.
const projectActions = [
  { id: "create", permission: "notes.write", mcp: { family: "write", tool: "open_project", carrier: "write_note" } },
  // A project's step waits on its check, so turning Projects off doesn't stop one: it stays offered (`packages/sdk/app.js`).
  { id: "check", permission: "notes.write", mcp: { family: "write", tool: "seat_check", carrier: "write_note" }, whenOff: true },
  { id: "number", permission: "notes.write", mcp: { family: "manage", tool: "project_ids", tier: "private" } },
  // Only the app's screens ask this. An agent gets the same from orient's health answer.
  { id: "unreached", permission: "notes.read", agent: { tool: "orient", args: { about: "health" } } },
];
module.exports = { projectActions };
