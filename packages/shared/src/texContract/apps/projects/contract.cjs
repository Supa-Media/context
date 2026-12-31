"use strict";
// Written by scripts/app-contracts.mjs from packages/projects/contract.cjs. Change it there.
// How an assistant's call becomes a Projects action. The Tex contract carries a copy of this file, since Tex installs
// the contract without this repository: after a change here or in `actions.cjs`, run
// `node scripts/app-contracts.mjs --write`. It may import only `actions.cjs` and `packages/shared/src/texShared/`.
const { projectActions } = require("./actions.cjs");
const { isNotePath, withoutTextExtension } = require("../../../texShared/fileKinds.cjs");

const projectWire = {
  create: {
    summary:
      "Open a tracked project in one call: args { slug, title, priority (P0-P4), builder, owner?, area?, status? (default 'in progress'), goal? }. " +
      "Writes projects/<slug>/about.md with its SUPA-NNN id and lifecycle.csv; never overwrites a project already there.",
    take: (call) => {
      const args = call.args && typeof call.args === "object" && !Array.isArray(call.args) ? call.args : {};
      const name = typeof args.slug === "string"
        ? args.slug.trim().toLowerCase().replace(/^projects\//, "").replace(/\/(?:about|overview|index|readme)\.md$/, "")
        : "";
      const slug = isNotePath(name) ? withoutTextExtension(name) : name;
      // write_note's path is required; the handler names the real path from the slug and the workspace's projects folder.
      return { path: `projects/${/^[a-z0-9-]+$/.test(slug) ? slug : "new-project"}/about.md`, open_project: args };
    },
  },
  check: {
    summary:
      "Have a fresh subagent check a project step of type 'subagent approval' as the seat its lifecycle.csv names: args { op: start, project, step, version } answers a brief for the subagent, " +
      "which calls { op: open, ticket } and { op: verdict, ticket, result (pass or fail), reasons }; the verdict sets the row and is mailed to whoever ran it.",
    take: (call) => {
      const args = call.args && typeof call.args === "object" && !Array.isArray(call.args) ? call.args : {};
      const folder = typeof args.project === "string" ? args.project.trim().replace(/\/(about\.md|lifecycle\.csv)?$/, "") : "";
      // write_note's path is required; the handler reads the project's own sheet from `project`.
      const known = /^[A-Za-z0-9][\w ./-]*$/.test(folder) && !folder.includes("..");
      return { path: `${known ? (folder.includes("/") ? folder : `projects/${folder}`) : "projects/project"}/lifecycle.csv`, seat_check: args };
    },
  },
  number: { summary: "Give every project with no id: line its stable id (SUPA-12), oldest first, archive included; dry_run counts without writing. Use path alone to give one note its id, making it a project (owner only).", take: call => ({ ...(call.args || {}) }) },
};

module.exports = { actions: projectActions, wire: projectWire };
