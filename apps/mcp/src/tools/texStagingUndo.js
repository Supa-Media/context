/**
 * `tex_staging_undo { since }`: PUT BACK EVERY NOTE TEX'S STAGING WORKER CHANGED IN THIS WORKSPACE SINCE A TIME
 * (the Tex staging rethink, 2026-12-03: staging runs against real workspaces, so its writes must be reversible in one
 * step before any non-staff person is on it).
 *
 * Which writes were staging's is read from the workspace's own audit trail, where the door stamped them
 * (`deployment: "tex-staging"`, `context/identity.js` `stampedActor`); nothing in the call names a path or a writer.
 * Each note staging saved is put back to its newest version from before `since`, through `write_note { restore }`, so
 * every gate a write meets (access, privacy, the etag check, the audit trail) is met here too, and the restore is itself
 * a version that can be undone the same way.
 *
 * It leaves a note alone, and says so, when:
 *   - anyone else changed it after `since` (a person's edit is never thrown away to undo staging's);
 *   - staging made it after `since` (nothing to go back to: it is listed for a person to remove);
 *   - its history keeps no version from before `since`, or the restore is refused.
 * Moves, archives and visibility changes are listed, not reversed.
 */

import { noteVersions, supported as collaborationSupported } from "@context/collaboration";
import { AUDIT_PREFIX } from "../../../../packages/shared/src/storageLayout.cjs";
import { getWithLegacyFallback } from "../storageLayout.js";
import { listAllKeysWithLegacy } from "../notes/storage.js";
import { timestampSlug } from "../notes/paths.js";
import { TEX_STAGING_DEPLOYMENT } from "../context/identity.js";
import { toolError, toolText } from "./results.js";

export const TEX_STAGING_UNDO_TOOL = "tex_staging_undo";

/** The actions that change a note's text, which a restore puts back. */
const TEXT_ACTIONS = new Set(["create_note", "update_note", "save_context", "meeting_note", "redact_note"]);
/** How far back an undo may reach: the editing history keeps a note's last saves, not its whole life. */
const MAX_SPAN_MS = 30 * 24 * 60 * 60_000;

/** The audit entries recorded at or after `sinceMs`, oldest first. */
async function entriesSince(store, sinceMs) {
  const from = `${AUDIT_PREFIX}${timestampSlug(new Date(sinceMs))}`;
  const keys = (await listAllKeysWithLegacy(store, AUDIT_PREFIX)).map(({ key }) => key).filter((key) => key >= from).sort();
  const entries = [];
  for (const key of keys) {
    const object = await getWithLegacyFallback(store, key);
    if (!object) continue;
    try {
      const entry = JSON.parse(await object.text());
      if (Date.parse(entry?.at) >= sinceMs && Array.isArray(entry.paths)) entries.push(entry);
    } catch {
      // A record that does not parse names no write.
    }
  }
  return entries;
}

/** What staging did since then, by path: `{ text, created, other }`, and the paths anyone else changed. */
function sortEntries(entries) {
  const staged = new Map();
  const others = new Set();
  const listed = [];
  for (const entry of entries) {
    const paths = entry.paths.filter((path) => typeof path === "string");
    if (entry.deployment !== TEX_STAGING_DEPLOYMENT) {
      for (const path of paths) others.add(path);
      continue;
    }
    if (!TEXT_ACTIONS.has(entry.action)) {
      listed.push(`${entry.action}: ${paths.join(" → ")}`);
      continue;
    }
    for (const path of paths) {
      const seen = staged.get(path) ?? { created: false };
      if (entry.action === "create_note") seen.created = true;
      staged.set(path, seen);
    }
  }
  return { staged, others, listed };
}

/**
 * The newest version saved before `sinceMs`, or null. Versions come newest first; each kept since then has its save
 * time, so the first one that is not from since then is the one to go back to. A note's first version keeps no time
 * (`@context/collaboration` `noteVersions`), and is from before when a later one is.
 */
async function versionBefore(store, path, sinceMs) {
  if (!collaborationSupported(store)) return null;
  const found = await noteVersions(store, path).catch(() => null);
  const versions = found?.versions ?? [];
  let index = 0;
  while (index < versions.length && Number.isFinite(versions[index].at) && versions[index].at >= sinceMs) index += 1;
  const version = versions[index] ?? null;
  // The current version with no time kept: nothing says it is from before, so nothing is put back.
  if (version === null || (version.current && !Number.isFinite(version.at))) return null;
  return version;
}

const textOf = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");

/**
 * `args.since` is an ISO time. `callTool(name, args)` runs one tool as this session, every gate included
 * (`session.js` `callToolForSession`).
 */
export async function texStagingUndo(args, store, { callTool, now = Date.now() } = {}) {
  const sinceMs = typeof args?.since === "string" ? Date.parse(args.since) : NaN;
  if (!Number.isFinite(sinceMs)) return toolError("since is an ISO time, such as 2026-12-03T09:00:00Z.");
  if (sinceMs > now) return toolError("since is in the future: nothing was written after it.");
  if (now - sinceMs > MAX_SPAN_MS) return toolError("since is more than 30 days ago: undo staging's writes a day or a week at a time.");
  const { staged, others, listed } = sortEntries(await entriesSince(store, sinceMs));
  const restored = [];
  const kept = [];
  for (const [path, seen] of staged) {
    if (others.has(path)) {
      kept.push(`${path}: changed by someone else since then, left as it is`);
      continue;
    }
    if (seen.created) {
      kept.push(`${path}: made by staging since then, left for a person to remove`);
      continue;
    }
    const version = await versionBefore(store, path, sinceMs);
    if (version === null) {
      kept.push(`${path}: no version from before then is kept`);
      continue;
    }
    if (version.current) {
      restored.push(`${path}: already as it was`);
      continue;
    }
    const result = await callTool("write_note", { path, restore: version.etag });
    if (result?.isError) kept.push(`${path}: not restored (${textOf(result).split("\n")[0].slice(0, 200)})`);
    else restored.push(`${path}: restored to ${version.etag}`);
  }
  const lines = [`tex-staging writes since ${new Date(sinceMs).toISOString()}: ${staged.size} note${staged.size === 1 ? "" : "s"} changed.`];
  if (restored.length) lines.push("", "Put back:", ...restored.map((line) => `- ${line}`));
  if (kept.length) lines.push("", "Left alone:", ...kept.map((line) => `- ${line}`));
  if (listed.length) lines.push("", "Other changes, not reversed here:", ...listed.map((line) => `- ${line}`));
  return toolText(lines.join("\n"));
}
