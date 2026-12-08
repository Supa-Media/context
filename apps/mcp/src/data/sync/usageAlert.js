/**
 * A stuck usage sync says so to a person, not only on its page (2026-12-04 to 12-08 it failed every hour for four
 * days, and nobody read the page). The second failed run in a row mails the holder of the source's `bug_area` (the
 * area bug reports are routed to, or the nearest holder above it) one note, through the same mailbox bug routing
 * writes; a run after that which still fails sends nothing more, and a good run starts the count again.
 *
 * Off with bug routing (`CONTEXT_BUG_ROUTING`): the holder is the workspace object's to resolve. Never throws, and
 * never changes the run's own answer beyond marking it `alerted`.
 */

import { bugRoutingOn } from "../../workspaceStore/bugRoutes.js";
import { frontMatterFields } from "./about.js";
import { appendRoutedLine } from "./bugRouting.js";
import { ownerReader } from "./runApp.js";
import { noteAndDataFolder, noteText, openStoreFor } from "./runParts.js";

/** The note's words: what failed, and where to look. No sheet's rows reach it. */
export const stuckText = (said) =>
  `The Context usage sync has failed twice in a row, so its sheets (bug-reports.csv among them) may be missing rows: ${said || "the sync failed"} See data/usage/about.md.`;

/**
 * `done` is this run's answer and `deps.source.last` the one before it. → `done`, with `alerted: true` once this
 * streak has been told (carried on every failed run after it, so it is told once).
 */
export async function alertWhenStuck(deps, done) {
  if (done?.outcome !== "failed") return done;
  const last = deps.source?.last ?? null;
  if (last?.outcome !== "failed") return done;
  if (last.alerted === true) return { ...done, alerted: true };
  if (!bugRoutingOn(deps.env)) return done;
  const sent = await tell(deps, String(done.said ?? "").trim());
  console.log(JSON.stringify({ event: "usage_sync_stuck_alert", sent }));
  return sent ? { ...done, alerted: true } : done;
}

async function tell(deps, said) {
  const { client, workspaceId, source } = deps;
  const now = typeof deps.now === "function" ? deps.now() : Date.now();
  try {
    const owner = await ownerReader(client, source.armedBy);
    if (owner.result) return false;
    const { reader } = owner;
    const found = await noteAndDataFolder(client, reader, source.noteId, "its about.md");
    if (found.result) return false;
    const about = await noteText(client, reader, found.path, "its about.md");
    if (about.result) return false;
    const area = String(frontMatterFields(about.text).bug_area ?? "").trim() || null;
    const answer = await client.bugs.holder({ area });
    if (answer?.served !== true || !answer.holder) return false;
    const opened = await openStoreFor(deps, workspaceId, source.armedBy);
    if (opened.result) return false;
    const line = { path: answer.holder.path, to: answer.holder.to, mailKind: "note", at: new Date(now).toISOString(), text: stuckText(said) };
    return await appendRoutedLine({ client, store: opened.store, workspaceId, armedBy: source.armedBy, reader, line, now });
  } catch {
    return false;
  }
}
