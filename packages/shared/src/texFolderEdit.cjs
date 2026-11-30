/**
 * Nobody but the person, and Tex acting for them, writes in their Tex folder (Architect, 2026-11-30: "refuse edit
 * shares on the tex/ folder and anything inside it, enforced on the server where shares are created"). A `team` base
 * there is refused too: a personal workspace's editors write what is open to the team, so it is an edit share in
 * effect (Architect, 2026-11-30). Read grants to named people stay the owner's choice. Both places a row's list is written ask this: the control plane's `setAccessRow`
 * (`apps/convex/functions/lib/nodes/setAccess.ts`) and the workspace object's `ws.write.access`
 * (`apps/mcp/src/workspaceStore/accessWrite.js`). Each finds the Tex folder its own way (the folder doing the `tex`
 * job, else a root `tex` folder doing none) and passes it here.
 */
"use strict";

/** Whether `path` is the Tex folder or beneath it, by case-folded path. */
function insideTexFolder(path, texFolder) {
  if (typeof path !== "string" || typeof texFolder !== "string" || texFolder === "") return false;
  const p = path.toLowerCase();
  const f = texFolder.toLowerCase();
  return p === f || p.startsWith(`${f}/`);
}

/** Whether a list naming `grantees` on `path` gives someone edit inside the Tex folder, and so is refused. */
function texEditRefused(path, texFolder, grantees) {
  return Array.isArray(grantees) && grantees.some((grantee) => grantee?.role === "edit") && insideTexFolder(path, texFolder);
}

/**
 * The one file in the Tex folder a team base may open: the person's own history, which nobody writes through a note
 * door (it is read only, `texStore/historyView.js`) and which the owner decided may be shared on its own (2026-11-04).
 */
const TEAM_READABLE = Object.freeze(["history.ledger.json"]);

/** Whether a `team` base on `path` would open the Tex folder to the workspace's editors, and so is refused. */
function texTeamRefused(path, texFolder, base) {
  if (base !== "team" || !insideTexFolder(path, texFolder)) return false;
  return !TEAM_READABLE.includes(String(path).slice(texFolder.length + 1).toLowerCase());
}

module.exports = { insideTexFolder, texEditRefused, texTeamRefused };
