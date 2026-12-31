/**
 * Routines over HTTP (`docs/decisions/routines.md`). Registered in `http.ts`:
 *
 *  - `POST /gateway/routines` (gateway secret): a write touched a routine
 *    root (`routines/` or `tex/routines/`).
 *  - `POST /agent-texts/routines/due` (texting Worker's secret): the runs due
 *    now, each with a short-lived grant its writer's object holds
 *    (`accessHandOff/jobMint.ts`). A run whose object does not take it is recorded `failed` and due again in a few minutes.
 *  - `POST /agent-texts/routines/result` (same): how one went, as a code.
 *  - `POST /gateway/time-zone` (gateway secret and the person's token): the workspace owner's zone, which the
 *    gateway writes a note's date properties in.
 *
 * None of them carries note text in either direction.
 */

import { ConvexError } from "convex/values";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { endJobGrants, mintJobGrant } from "../accessHandOff/jobMint";
import { badRequest, json, randomOpaqueToken, stringField } from "../gatewayAuth";
import { INVALID_SCOPE } from "../routines/runs";
import { confirmRoutines } from "../routines/sync";
import { homeRoutineOf } from "@context/shared/src/routines.cjs";
import { MAX_DUE_RUNS, isRoutineOutcome } from "../routines/model";

/** Most routines one save asks about. */
const MAX_CONFIRMED = 10;

/**
 * `POST /gateway/routines` — `{ workspaceId, userId?, paths }` → `{ ok: true }`.
 *
 * The same answer whatever it names, like `/gateway/website`: a holder of the
 * gateway secret can make a workspace re-read its own routine folders
 * (`routines/` and `tex/routines/`), and name a writer who is kept only if
 * they can write there now. It learns
 * nothing, and it cannot add a row a scan of that workspace's own bucket would
 * not add.
 *
 * With `confirm: true` the scan runs before the answer, which adds `taken`: for each path in a chat's home that the
 * scheduler has a row for, when it next runs. The gateway asks only for a routine its caller has just saved
 * (`apps/mcp/src/notes/routineConfirm.js`), and an answer is a time, never a note's text.
 */
export async function gatewayRoutinesHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const answered = () => json({ ok: true });
  const workspaceId = stringField(body, "workspaceId");
  const userId = body.userId === undefined ? undefined : stringField(body, "userId");
  if (workspaceId === null || userId === null || !Array.isArray(body.paths)) return answered();
  const paths = body.paths.filter((path): path is string => typeof path === "string").slice(0, 200);
  try {
    await ctx.runMutation(internal.functions.routines.recordRoutineSignal, {
      workspaceId,
      ...(userId === undefined ? {} : { userId }),
      paths,
    });
    const homes = body.confirm === true ? paths.filter((path) => homeRoutineOf(path) !== null).slice(0, MAX_CONFIRMED) : [];
    if (homes.length > 0) return json({ ok: true, taken: await confirmRoutines(ctx, workspaceId as Id<"workspaces">, homes) });
  } catch {
    // Answered the same: a malformed id is not a different reply.
  }
  return answered();
}

/**
 * `POST /agent-texts/routines/due` — `{}` → every run due now (the cron), or
 * `{ scope: { workspaceId, path } }` → the one routine's run, if it is due now
 * (an alarm). Both → `{ runs: [{ runId, accessToken, path, timeZone, send,
 * phones, nextRunAt }] }`. A scope that does not name a workspace is a 400.
 *
 * The plaintext tokens are made here and returned once; only their hashes
 * reach the database, with a refresh hash nobody was given.
 */
export async function agentRoutinesDueHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const scope = dueScopeOf(body.scope);
  if (scope === "invalid") return badRequest();
  const runIds = Array.from({ length: MAX_DUE_RUNS }, () => `run_${randomOpaqueToken(16)}`);
  let claimed;
  try {
    claimed = await ctx.runMutation(internal.functions.routines.claimDueRoutines, {
      runIds,
      ...(scope === null ? {} : { scope }),
    });
  } catch (error) {
    // Only a scope the table cannot read is a 400; anything else is the server's failure, as it always was.
    if (scope !== null && error instanceof ConvexError && error.data === INVALID_SCOPE) return badRequest();
    throw error;
  }
  // Each writer's sign-in at once, so one person's slow object holds up nobody else's run.
  const minting = new Map<string, Promise<string | null>>();
  const handed = await Promise.all(claimed.map(async ({ writer, workspaceId, ...run }) => {
    // A chat routine's run carries no token: the chat's own turn mints one.
    if (writer === undefined || workspaceId === undefined) return run;
    const key = `${workspaceId}:${writer}`;
    const minted = minting.get(key) ?? mintJobGrant(ctx, writer, async (token) => await ctx.runMutation(internal.functions.texJobGrants.grantTexJob, { userId: writer, job: "routine", workspaceId, token }))
      .then((answer) => (answer.status === "granted" ? answer.accessToken : null), () => null);
    minting.set(key, minted);
    const accessToken = await minted;
    return accessToken === null ? { ...run, notStarted: true as const } : { ...run, accessToken };
  }));
  const runs = [];
  for (const run of handed) {
    // No token, no run: its lease goes and it is due again in a few minutes.
    if ("notStarted" in run) await ctx.runMutation(internal.functions.routines.recordRoutineResult, { runId: run.runId, outcome: "failed", notStarted: true }).catch(() => null);
    else runs.push(run);
  }
  return json({ runs });
}

/** The scope a due call names: none (`null`, the cron's), one routine, or `"invalid"`. */
function dueScopeOf(value: unknown): { workspaceId: string; path: string } | null | "invalid" {
  if (value === undefined) return null;
  if (typeof value !== "object" || value === null) return "invalid";
  const { workspaceId, path } = value as Record<string, unknown>;
  if (typeof workspaceId !== "string" || workspaceId.length === 0 || workspaceId.length > 128) return "invalid";
  if (typeof path !== "string" || path.length === 0 || path.length > 1024 || path.includes("\0")) return "invalid";
  return { workspaceId, path };
}

/**
 * `POST /agent-texts/routines/result` — `{ runId, outcome, texted }` →
 * `{ status: "recorded" | "unknown" }`. Any other field is ignored, and an
 * outcome outside the closed list is refused: nothing a run said is kept.
 */
export async function agentRoutinesResultHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const runId = stringField(body, "runId");
  const outcome = body.outcome;
  if (runId === null || runId.length > 128 || !isRoutineOutcome(outcome)) return badRequest();
  const { status, ended } = await ctx.runMutation(internal.functions.routines.recordRoutineResult, { runId, outcome });
  if (ended !== undefined) await endJobGrants(ctx, ended.userId, ended.grants);
  return json({ status });
}

/**
 * `POST /gateway/time-zone` — `{ accessToken, expectedWorkspaceId }` → `{ timeZone }`: the zone of the workspace's
 * owner, for the date properties the gateway fills (`apps/mcp/src/notes/dateStamp.js`). The two proofs, like every
 * gateway route: the workspace must be one the token's live grant reaches, and `{ timeZone: null }` is the one
 * answer for a token or workspace that does not clear, and for an owner who never set a zone.
 */
export async function gatewayTimeZoneHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expected = stringField(body, "expectedWorkspaceId");
  if (accessToken === null || expected === null || expected.length > 256) return json({ timeZone: null });
  const session = await ctx.runQuery(internal.functions.controlPlane.resolveGrantByAccessToken, {
    hashedAccessToken: await hashToken(accessToken),
    places: [expected],
  });
  const entry = session?.workspaces.find((workspace) => workspace.workspaceId === expected);
  if (!entry) return json({ timeZone: null });
  const timeZone = await ctx.runQuery(internal.functions.routines.ownerTimeZone, { workspaceId: entry.workspaceId as Id<"workspaces"> });
  return json({ timeZone });
}
