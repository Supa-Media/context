/** Planned dependencies are step IDs. Row order only breaks ties between peers. */
function lifecycleGraph(rows) {
  const invalid = problem => ({ problem, eligible: new Set() });
  const byId = new Map(rows.map(row => [row.id, row]));
  if (byId.size !== rows.length || rows.some(row => !row.id || row.id.includes(",")))
    return invalid("Step IDs must be unique and cannot contain commas");
  const children = new Map();
  const counts = new Map();
  const eligible = new Set();
  const queue = [];
  for (const row of rows) {
    const deps = new Set(String(row.depends_on || "").split(",").map(id => id.trim()).filter(Boolean));
    counts.set(row.id, deps.size);
    if (!deps.size) queue.push(row.id);
    let ready = !row.blocked_by && ["active", "waiting", "failed", "ready", "pending"].includes(row.state);
    for (const dep of deps) {
      const parent = byId.get(dep);
      if (!parent) return invalid("Unknown prerequisite " + dep + " for " + row.id);
      if (!["done", "skipped"].includes(parent.state)) ready = false;
      if (!children.has(dep)) children.set(dep, []);
      children.get(dep).push(row.id);
    }
    if (ready) eligible.add(row.id);
  }
  // Iterative validation also covers disconnected cycles and deep plans.
  for (const id of queue) {
    for (const child of children.get(id) || []) {
      const count = counts.get(child) - 1;
      counts.set(child, count);
      if (!count) queue.push(child);
    }
  }
  if (queue.length !== rows.length) return invalid("Circular step dependencies");
  return { eligible, problem: "" };
}

const marker = /(?:^| )\[check: ((?:ticket [0-9a-f]{64} · (?:for [a-z0-9-]+ · )?)?fails \d{1,4})\]$/;
const reviewEvidence = value => String(value ?? "").replace(marker, "");
/** The column a step's checks are kept in. */
const RUN_COLUMN = "check_run";
/** Whether `path` is a lifecycle sheet. */
const isLifecyclePath = path => typeof path === "string" && /(^|\/)lifecycle\.csv$/i.test(path);
module.exports = { lifecycleGraph, marker, reviewEvidence, RUN_COLUMN, isLifecyclePath };
