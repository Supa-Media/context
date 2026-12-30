import { meetingPlan } from "../../../../packages/meetings/src/months.js";
import { PENDING_TTL_MS } from "./accessRows.js";
import { commitAccess, judgingSet, keepRules } from "./accessWrite.js";
import { treeOps } from "./treeOps.js";
import { treeChange } from "./treeWrites.js";
import { updateMoveVis } from "./moveLog.js";
import { WriteOpRefused } from "./writeRefusal.js";

const refused = code => ({ answer: { ok: false, code }, narrows: false });

// Internal personal-workspace migration. No caller-supplied paths or grants.
// The plan and moves share serveWrites' transaction, including mirror entries.
export function meetingMonths(ctx, { dryRun, configured }) {
  if (typeof dryRun !== "boolean" || typeof configured !== "boolean" || ctx.rows.home() !== "object") return refused("INVALID");
  const set = judgingSet(ctx);
  if (!set || set.pending.some(p => p.base === "team" && p.at >= ctx.now - PENDING_TTL_MS) || set.accounts) return refused("BUSY");
  const ops = treeOps(ctx.sql, { mintId: ctx.mintId });
  const legacy = (ops.jobs().inbox ?? "inbox") + "/meetings";
  const rows = ctx.sql.exec(
    // full-scan-ok: manual migration must include case variants and renamed jobs, result capped at 5001.
    "SELECT path, kind, role, archive_of FROM ws_rows WHERE gone = 0 AND (instr(path, '/') = 0 OR role = 'meetings' OR lower(path) LIKE 'meetings/%' OR lower(path) = lower(?) OR lower(substr(path, 1, ?)) = lower(?)) LIMIT 5001",
    legacy, Array.from(legacy).length + 1, legacy + "/",
  ).toArray();
  if (rows.length > 5000 || rows.some(r => r.path === legacy && r.archive_of)) return refused("REVIEW");
  const live = ctx.access.liveOf();
  const rules = set.rows.flatMap(r => [r, { ...r, path: live(r) }]);
  const plan = meetingPlan(legacy, configured, rows, rules);
  if (!plan) return refused("REVIEW");
  const changes = [];
  const root = "meetings";
  const batch = plan.moves.slice(0, 20);
  const moving = plan.source !== root;
  const held = ctx.rows.byPath(plan.source);
  const pin = !held || !set.rows.some(r => r.kind === "folder" && r.token === (held.noteId ?? held.id) && r.base === "private");
  const answer = { ok: true, files: dryRun ? plan.moves.length : batch.length,
    changed: !configured || !held?.role || pin || moving || batch.length > 0, more: !dryRun && plan.moves.length > batch.length };
  if (dryRun || !answer.changed) return { answer, narrows: false };
  let firstMoveSeq = 0;
  function move(from, to) {
    const result = ops.move({ from, to, now: ctx.now, meetingsPath: legacy });
    if (!result.ok) throw new WriteOpRefused("meeting move refused");
    if (result.logSeq > 0 && (firstMoveSeq === 0 || result.logSeq < firstMoveSeq)) firstMoveSeq = result.logSeq;
    changes.push(treeChange(result.moved, result.folders, result.removed, null, false));
  }
  if (plan.create) {
    const made = ops.createFolder({ path: root, now: ctx.now, meetingsPath: root });
    if (!made.created) throw new WriteOpRefused("meeting creation refused");
    const folders = made.folders.map(({ id, noteId, path, role, at }) => ({ id, noteId, path, role, at }));
    changes.push({ op: "tree", record: { folders, moves: [], removed: [], trash: false }, objectAt: folders[0].at });
  }
  if (pin) changes.push(commitAccess(ctx, set, ctx.rows.byPath(plan.source), { base: "private", grantees: [] }).change);
  if (moving) move(legacy, root);
  if (held && !held.role) ctx.rows.arrange(held.id, { role: "meetings" });
  for (const { from, to } of batch) move(from, to);
  keepRules(ctx, ctx.access.set().version);
  if (firstMoveSeq > 0) updateMoveVis(ctx.sql, firstMoveSeq);
  return { answer, changes, narrows: false, rules: true };
}
