/** Where a project's lifecycle sheet is. Apart from `lifecycle.ts`, which reads what a sheet holds: the console loads this when it opens and not that. */

export const LIFECYCLE_FILE = "lifecycle.csv";

/**
 * Where a project's own lifecycle is: beside its front note, in its own folder; for a one-note project
 * (`projects/x.md`), beside the note as `projects/x.lifecycle.csv`, so it never lands on the shared file
 * that covers the whole folder (SUPA-191 fix 2, 2026-12-09).
 */
export function lifecyclePathOf(projectPath: string, kind: "folder" | "note"): string {
  const path = projectPath.replace(/\/+$/, "");
  if (kind === "folder") return `${path}/${LIFECYCLE_FILE}`;
  return `${path.replace(/\.[^./]+$/, "")}.${LIFECYCLE_FILE}`;
}

/**
 * Where a project's lifecycle is looked for, nearest first (SUPA-191 fix 2, 2026-12-09): its own copy, then
 * the `lifecycle.csv` of each folder above it, up to the workspace's top. A project kept under `archive/`, or in a
 * folder whose name starts with `_` (`_templates/`), gets only its own copy, as the gateway's `projectPlace`
 * hands those no id: an archived or template project is not started from the folder's steps.
 */
export function lifecycleCandidates(projectPath: string, kind: "folder" | "note"): string[] {
  const own = lifecyclePathOf(projectPath, kind);
  const parts = projectPath.replace(/\/+$/, "").split("/");
  if (parts[0]?.toLowerCase() === "archive" || parts.some((part) => part.startsWith("_"))) return [own];
  const above: string[] = [];
  for (let depth = parts.length - 1; depth >= 0; depth -= 1) above.push([...parts.slice(0, depth), LIFECYCLE_FILE].join("/"));
  return [own, ...above];
}
