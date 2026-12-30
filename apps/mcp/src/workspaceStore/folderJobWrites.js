/** The control plane checks ownership. The workspace rechecks visibility for
 * both folders against its current rules, and changes their jobs atomically. */
import { decideJobChange } from "../../../../packages/shared/src/folderJobChange.cjs";
import { NO_JOB } from "../../../../packages/shared/src/folderRoles.cjs";
import { HOMES } from "./api.js";
import { heldFolderJobs } from "./jobsAnswer.js";
import { folderVisibleAtScope } from "./listing.js";
import { judgeOf } from "./treeWrites.js";
import { WriteOpRefused } from "./writeRefusal.js";

const text = value => typeof value === "string" && value !== "" && value.length <= 1024 && !value.includes("\0");
const result = (answer, touched = []) => ({ answer, touched, change: null, narrows: false });
const missing = () => result({ ok: false, code: "FILE_NOT_FOUND", message: "There is no folder there." });

function folderJob(ctx, body) {
  const { job, path, groups, userId } = body;
  if (!text(job) || (path !== null && !text(path))) throw new WriteOpRefused("a job names a folder or null");
  if (groups !== undefined && !(Array.isArray(groups) && groups.every(group => typeof group === "string"))) throw new WriteOpRefused("groups are a list of names");
  if (userId != null && !text(userId)) throw new WriteOpRefused("a user id is text");
  if (ctx.rows.home() !== HOMES.OBJECT) return result({ ok: false, code: "NOT_HOME" });
  const judge = judgeOf(ctx, body);
  if (!judge.parsed) return missing();
  const sees = at => folderVisibleAtScope(at, judge.clearance, judge.parsed.rules, judge.parsed.overrides);
  if (path !== null && (!sees(path) || path === ".context/trash" || path.startsWith(".context/trash/"))) return missing();
  const target = path === null ? null : ctx.lookupLive(path);
  const change = decideJobChange(heldFolderJobs(ctx.sql, () => true), job, path, () => target?.kind === "folder");
  if ("code" in change) return result({ ok: false, ...change });
  const writes = [];
  for (const at of change.clear) {
    const old = ctx.lookupLive(at);
    if (!sees(at) || old?.kind !== "folder") return missing();
    writes.push({ id: old.id, path: at, role: NO_JOB });
  }
  if (change.set !== null) writes.push({ id: target.id, path, role: job });
  const touched = [];
  for (const row of writes) if (ctx.rows.arrange(row.id, { role: row.role })) touched.push(row.path);
  return result({ ok: true }, touched);
}

export const FOLDER_JOB_WRITE_OPS = Object.freeze({ "ws.write.folderJob": folderJob });
