/**
 * Auto-sync the published org chart when an authorized owner (or admin assistant) saves a position note
 * (`organization/positions/<slug>/about.md` or `organization/positions/<slug>.md`).
 *
 * Why: updating `actor:` / `holder:` on a position's `about.md` previously left the published chart stale until a
 * separate manual chart republish, locking the newly seated holder out of `organization/positions/<slug>/` with
 * FORBIDDEN. Re-running `publishChart` immediately on an owner's save keeps the published chart in sync without
 * weakening any security invariant:
 * - Only runs when `CONTEXT_ORG_CORE` is on. With `CONTEXT_ORG_AUTOPUBLISH` on (SUPA-268) an owner's own save also
 *   creates the first chart when none exists and the position notes are valid; an assistant never creates one
 *   (`publishChart` refuses it), and with the flag `off` a missing chart is left missing.
 * - Non-owners, helper threads and unauthorized bots are skipped cleanly. A bot connects through its person's owner account,
 *   so its save republishes only when the chart seats it as that person's admin assistant (the manual publish rule);
 *   admin assistants still pass through `assistantChartProblems`
 *   (cannot touch their own bots' seats, rules, or authorizedHumans).
 * - Pure prose edits that do not change any seat binding do not bump the chart version.
 * - Any validation error (e.g. mid-edit syntax issue) leaves the note save intact and skips the chart publish.
 */
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { boundBotsOf } from "../mail/boundBot.js";
import { SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { objectReader } from "../store/objectLookup.js";
import { publishChart, readRecord } from "./authorityChart.js";
import { orgCoreOn } from "./orgCore.js";
import { organizationFiles } from "./organizationFiles.js";
import { isPositionNotePath } from "./positionPaths.js";
import { factJobs } from "../tree/facts.js";

/**
 * `CONTEXT_ORG_AUTOPUBLISH` (SUPA-268): widens the trigger from position notes to any note under `organization/`
 * (areas, moves). On unless the deployment sets it to `off`, per Linus (CTO, 2026-12-20); `off` restores the
 * position-note-only trigger. It still needs `CONTEXT_ORG_CORE` and an existing chart.
 */
export function orgAutopublishOn(env) {
  const value = typeof env?.CONTEXT_ORG_AUTOPUBLISH === "string" ? env.CONTEXT_ORG_AUTOPUBLISH.trim().toLowerCase() : "";
  return value !== "off" && value !== "0" && value !== "false";
}

function isOrganizationNotePath(path) {
  return typeof path === "string" && path.startsWith("organization/") && isNotePath(path);
}

/**
 * The workspace's areas folder: a seat's areas come from `<areas>/<name>/about.md` naming the position
 * (`organizationFiles.js`). It is `organization/areas` in a workspace laid out that way, and `areas` by default,
 * outside `organization/`, so it is watched in its own right.
 */
async function areasRootOf(store) {
  const jobs = await factJobs(store).catch(() => null);
  return jobs?.jobs?.areas ?? "areas";
}

function within(path, root) {
  const trimmed = path.replace(/^\/+|\/+$/g, "");
  return trimmed === root || trimmed.startsWith(root + "/");
}

/** An area's own note, `<areas>/<name>/about.md`, the one note there that can seat an area. */
function isAreaNotePath(path, areasRoot) {
  return path.startsWith(areasRoot + "/") && path.endsWith("/about.md");
}

/** A moved or archived note or folder inside `organization/` or the areas folder, at either end of the move. */
function touchesOrganization(path, areasRoot) {
  if (typeof path !== "string") return false;
  return within(path, "organization") || within(path, areasRoot);
}

/**
 * After a move, a batch of moves or an archive (SUPA-268): republish when any source or destination is in
 * `organization/`, so a position moved, renamed or archived updates the chart like a save does. Skipped when the
 * flag is `off` or the move answered an error. Never throws.
 */
export async function syncPublishedChartAfterOrganizationMove(store, paths, result) {
  if (result?.isError || !orgAutopublishOn(store?.env)) return { synced: false };
  const areasRoot = await areasRootOf(store);
  if (!(Array.isArray(paths) ? paths : []).some((path) => touchesOrganization(path, areasRoot))) return { synced: false };
  return republish(store).catch(() => ({ synced: false }));
}

function seatSignature(positions) {
  return [...positions]
    .map((p) => ({
      id: p.id,
      kind: p.kind,
      actor: p.actor ?? null,
      parent: p.parent ?? null,
      path: p.path ?? null,
      title: typeof p.title === "string" ? p.title.trim() : "",
      areas: [...(p.areas ?? [])].sort(),
      aliases: [...(p.aliases ?? [])].sort(),
    }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

/**
 * After a position note is saved, republish the existing org chart if the caller is authorized and seat bindings changed.
 * Never throws: returns `{ synced: true, version }` when republished, else `{ synced: false }`.
 */
export async function syncPublishedChartOnPositionSave(store, path) {
  if (!(await watchesSave(store, path))) return { synced: false };
  return republish(store);
}

/** Whether a save at `path` can change the chart. The areas folder is asked for only for an owner's `about.md`. */
async function watchesSave(store, path) {
  if (isPositionNotePath(path)) return true;
  if (!orgAutopublishOn(store?.env) || typeof path !== "string") return false;
  if (isOrganizationNotePath(path)) return true;
  if (!path.endsWith("/about.md") || store?.actor?.role !== "owner" || store.actor.helper) return false;
  return isAreaNotePath(path, await areasRootOf(store));
}

async function republish(store) {
  const skipped = { synced: false };
  const actor = store?.actor;
  if (!orgCoreOn(store?.env, actor?.workspaceSlug)) return skipped;
  if (actor?.role !== "owner" || !actor.userId || actor.helper) return skipped;

  const reading = objectReader(store?.objectReading ?? {});
  if (!reading || reading.judged?.audience !== "member" || reading.judged?.setupRead) return skipped;
  const { client, judged: reader } = reading;
  if (typeof client?.readDecision !== "function" || typeof client?.replaceDecision !== "function") return skipped;

  const previous = await readRecord(client, "chart");
  // No chart yet: the first one is made from the position notes (CTO ruling, SUPA-268), unless the flag is off.
  const first = !previous;
  if (first ? !orgAutopublishOn(store?.env) : !previous.record || !Array.isArray(previous.record.mailSeats)) return skipped;
  if (first && typeof client.createDecision !== "function") return skipped;

  const session = {
    role: actor.role,
    workspaceId: actor.workspaceId,
    workspaceSlug: actor.workspaceSlug,
    actorUserId: actor.userId,
    grantId: actor.grantId,
    scope: store?.objectReading?.scope ?? "team",
    scopes: [SCOPE_READ, SCOPE_WRITE],
  };
  const [files, bound] = await Promise.all([
    organizationFiles({ store, session }),
    boundBotsOf(store).catch(() => []),
  ]);
  if (!Array.isArray(files?.positions) || files.positions.length === 0 || files.issues?.length) return skipped;

  if (!first && JSON.stringify(seatSignature(previous.record.mailSeats)) === JSON.stringify(seatSignature(files.positions))) {
    return skipped;
  }

  const bots = bound.map((b) => b.bot).filter((b) => typeof b === "string" && b.trim() !== "");
  const human = bots.length === 0;
  // Only the owner's own connection creates a first chart; an assistant acts on what the owner last published.
  if (first && !human) return skipped;
  const principal = { human, actors: human ? [actor.userId] : bots, observer: false };
  const args = {
    expectedVersion: previous?.version ?? 0,
    chart: {
      positions: files.positions,
      links: previous?.record.links ?? [],
      authorizedHumans: previous?.record.authorizedHumans ?? {},
      rules: previous?.record.rules ?? [],
    },
  };

  try {
    const published = await publishChart({ client, reader, session, store, args, principal, previous: previous ?? null, files });
    return { synced: true, version: published?.version ?? (previous?.version ?? 0) + 1 };
  } catch {
    return skipped;
  }
}
