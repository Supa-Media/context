// The workspace's authoritative tree supplies both live rows and access rules.
// Move the private folder as a unit to preserve its id, links and existing groups.
// Only refile loose generated names or the historical YYYY/MM form.
/**
 * @param {string} legacy
 * @param {boolean} configured
 * @param {{path:string,kind:string,role?:string|null}[]} rows
 * @param {{path:string,base?:string|null,grantees?:unknown[]}[]} rules
 */
export function meetingPlan(legacy, configured, rows, rules) {
  const root = "meetings";
  const under = (path, at) => path === at || path.startsWith(at + "/");
  const fold = path => path.split("/").map(s => s.trim().normalize("NFKC").toLowerCase()).join("/");
  const old = rows.find(r => r.path === legacy);
  const top = rows.find(r => r.path === root);
  const source = old ? legacy : root;
  const folder = old ?? top;
  if ((old && (top || configured)) || (configured && !top) ||
      (folder && (folder.kind !== "folder" || (folder.role != null && folder.role !== "meetings"))) ||
      (top && !configured && top.role !== "meetings")) return null;
  const paths = new Map();
  for (const row of rows) {
    if (row.role === "meetings" && row.path !== source) return null;
    const key = fold(row.path);
    if (!under(key, root) && !under(key, fold(legacy))) continue;
    if (!folder || !under(row.path, source) || paths.has(key) ||
        (row.path !== source && row.role && row.role !== "none")) return null;
    paths.set(key, row);
  }
  for (const rule of rules) {
    const key = fold(rule.path);
    if (!under(key, root) && !under(key, fold(legacy)) && !under(fold(source), key)) continue;
    if (rule.base === "team" || rule.grantees?.length) return null;
  }
  // Some older captures predate role tags. Require evidence for every
  // item before adopting such a tree, including manually grouped dates.
  if (old && !old.role) {
    const children = [...paths.values()].filter(r => r !== old);
    if (!children.some(r => r.kind === "file" && !r.path.includes("/untitled-")) || children.some(r => {
      const name = r.path.split("/").pop() ?? "";
      if (r.kind === "file" && /^(\d{4}-\d{2})\/untitled-\1-\d{2}\.md$/.test(r.path.slice(legacy.length + 1))) return false;
      return r.kind === "folder"
        ? !/^(?:\d{4}(?:-\d{2})?|\d{2}|\d{4}-\d{2}-\d{2}-to-\d{2}|[a-z]{3}-\d{2}(?:-to-\d{2})?)$/.test(name)
        : !/^\d{4}-\d{2}-\d{2}-[^/]+-[0-9abcdefghjkmnpqrstvwxyz]{8}\.md$/.test(name);
    })) return null;
  }
  const moves = [];
  const inputs = Array.from(paths.values());
  for (const row of inputs) {
    if (row.kind !== "file") continue;
    const tail = row.path.slice(source.length + 1);
    const match = /^(?:(\d{4})\/(\d\d)\/)?((\d{4}-\d\d-\d\d)-[^/]+-[0-9abcdefghjkmnpqrstvwxyz]{8}\.md)$/.exec(tail);
    if (!match) continue;
    const [, year, month, file, day] = match;
    const group = day.slice(0, 7);
    if (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day ||
        (year && year + "-" + month !== group)) continue;
    const parent = paths.get(fold(source + "/" + group));
    const target = fold(source + "/" + group + "/" + file);
    if ((parent && parent.kind !== "folder") || paths.has(target)) return null;
    paths.set(target, row);
    moves.push({ from: root + "/" + tail, to: root + "/" + group + "/" + file });
  }
  return { source, create: !folder, moves };
}
