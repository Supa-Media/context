/**
 * Path and Markdown-shape eligibility without the collaboration engine.
 *
 * This module intentionally has no Yjs (or other package) dependency. Storage
 * adapters use it while building Workers that do not need CRDT support, such
 * as the email worker. Keep the public `eligible` export in index.js backed by
 * this same predicate so the storage seam and engine cannot drift. Storage
 * generation stamps use the narrowly wider `eligibleForStorageStamp` variant
 * for the protected privacy manifest and the activity file; the CRDT-facing
 * `eligible` export keeps both excluded.
 */

/**
 * Root notes that Context rebuilds whole and that nobody edits together, so they keep no editing history.
 *
 * `activity.md` is regenerated on every reportable write (`packages/shared/src/activity.cjs`: "edit it by hand and
 * the next write rewrites it"), and the control plane already writes it as plain Markdown. As a document with
 * `gc: false` its state kept every line ever written: about 10 MB in one workspace, rewritten and handed back to the
 * gateway on every save, which filled the isolate (`projects/context-mcp-memory`, 2026-12-05). Both writers now save
 * it with a conditional put, so a write that landed since the read is a conflict to rebuild from, never a merge.
 */
const GENERATED_WHOLE = new Set(["activity.md"]);

function eligibleImpl(path, text, forStorageStamp) {
  if (
    typeof path !== "string" ||
    typeof text !== "string" ||
    path.length === 0 ||
    path.startsWith("/") ||
    !path.endsWith(".md")
  ) return false;
  const parts = path.split("/");
  const basename = parts.at(-1) || "";
  if (parts.some((part) => part === "" || part.startsWith("."))) return false;
  if (basename === "privacy.md" && !forStorageStamp) return false;
  if (GENERATED_WHOLE.has(path) && !forStorageStamp) return false;
  if (/\.(?:excalidraw(?:\.md)?|excalidraw\.json)$/i.test(basename)) return false;
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const frontmatterEnd = body.startsWith("---") ? body.indexOf("\n---", 3) : -1;
  if (
    frontmatterEnd >= 0 &&
    /^\s*context_encryption\s*:\s*v?\d+\s*$/m.test(body.slice(3, frontmatterEnd))
  ) return false;
  return true;
}

export function eligible(path, text = "") {
  return eligibleImpl(path, text, false);
}

/** Markdown storage metadata may stamp the protected privacy manifest and the activity file. */
export function eligibleForStorageStamp(path, text = "") {
  return eligibleImpl(path, text, true);
}
