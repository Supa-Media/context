"use strict";
// Written by scripts/app-contracts.mjs from packages/projects/actions.cjs. Change it there.
// What Projects can be asked to do. Its manifest and the Tex contract both read this list (`contract.cjs`), and the
// console loads it at startup, so nothing else belongs here.
const projectActions = [
  { id: "create", permission: "notes.write", mcp: { family: "write", tool: "open_project", carrier: "write_note" } },
  // A project's step waits on its check, so turning Projects off doesn't stop one: it stays offered (`packages/sdk/app.js`).
  { id: "check", permission: "notes.write", mcp: { family: "write", tool: "seat_check", carrier: "write_note" }, whenOff: true },
  { id: "number", permission: "notes.write", mcp: { family: "manage", tool: "project_ids", tier: "private" } },
  // Only the app's screens ask this. An agent gets the same from orient's health answer.
  { id: "unreached", permission: "notes.read", agent: { tool: "orient", args: { about: "health" } } },
];
module.exports = { projectActions };
