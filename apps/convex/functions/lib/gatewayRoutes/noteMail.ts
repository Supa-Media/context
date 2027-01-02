/**
 * Note mail over HTTP (`functions/noteMail.ts`, `docs/decisions/note-mail.md`):
 *
 *  - `POST /gateway/mail/join` `{ accessToken, workspaceId, path, name, jobId?, machineId? }` →
 *    `{ mailbox }`, `{ error: "name_taken" | "refused" }`, or `{ error: "own_name", name }` when a job part joins
 *    under a name that is not its job's own. With `carry: "look"` nothing is added: `{ mailbox }` is this
 *    connection's own and `{ free: true }` a name nobody live holds here; `carry: "moved"` marks that own join moved to
 *    the note's object, which has kept it.
 *  - `POST /gateway/mail/get` `{ accessToken, mailboxId }` → `{ mailbox | null }`.
 *  - `POST /gateway/mail/leave` `{ accessToken, workspaceId, path, name? }` → `{ left: [names] }` or
 *    `{ error: "refused" }`: this connection's own joins on the note removed (`leaveMailbox`).
 *  - `POST /gateway/mail/hand-over` `{ accessToken, workspaceId, name, fromGrants? }` → `{ moved }` or
 *    `{ error: "refused" }`: a bot set up again at a new card takes over the joins its earlier logins (`fromGrants`, as
 *    the workspace's object has them bound) or dead connections left under its mail name (`handOverBotJoins`).
 *  - `POST /gateway/mail/read` `{ accessToken, mailboxId, readThrough }` → `{ ok }`.
 *  - `POST /gateway/mail/jobs` `{ accessToken, workspaceId, path }` →
 *    `{ mailboxes: [{ mailboxId, name, jobId | machineId and machineWorkspaceId, own }] }`.
 *  - `POST /gateway/mail/tex`, `/gateway/mail/tex-seat`, `/gateway/mail/chat`: Tex in mail (`gatewayMailTexHandler`,
 *    `gatewayMailTexSeatHandler`, `gatewayMailChatHandler`).
 *
 * The access token is the second proof, as for the session: each answer is
 * about the grant that token belongs to and nothing else. No mail text
 * crosses in either direction.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { boundToken } from "../accessHandOff/boundMint";
import { objectSecret } from "../accessHandOff/objectMint";
import { textsAhead, textsNotKept } from "../accessHandOff/textsMint";
import { insideByRows } from "../controlPlane/seatNoteShares";
import { hashToken } from "../crypto";
import { json, randomOpaqueToken, stringArrayField, stringField } from "../gatewayAuth";
import { OWN_SESSION } from "../../texMail";
import { TEXTS_GRANT_TTL_MS } from "../../textLinks";

export async function gatewayMailJoinHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const workspaceId = stringField(body, "workspaceId");
  const path = stringField(body, "path");
  const name = stringField(body, "name");
  // Optional: the Tex background job whose turn is joining. Absent is fine; present but not a string is refused.
  const jobId = body.jobId === undefined ? undefined : stringField(body, "jobId");
  // Optional: the person's own machine whose session is joining (`device`), so mail is pushed to it.
  const machineId = body.machineId === undefined ? undefined : stringField(body, "machineId");
  if (accessToken === null || workspaceId === null || path === null || name === null || jobId === null || machineId === null) {
    return json({ error: "refused" });
  }
  let answer;
  try {
    answer = await ctx.runMutation(internal.functions.noteMail.joinMailbox, {
      hashedAccessToken: await hashToken(accessToken),
      workspaceId,
      path,
      name,
      mailboxId: `mb_${randomOpaqueToken(8)}`,
      ...(jobId !== undefined ? { jobId } : {}),
      ...(machineId !== undefined ? { machineId } : {}),
      ...(body.carry === "look" || body.carry === "moved" ? { carry: body.carry } : {}),
      ...(typeof body.readThrough === "string" ? { readThrough: body.readThrough } : {}),
    });
  } catch {
    return json({ error: "refused" });
  }
  if (answer.ok && "free" in answer) return json({ free: true });
  if (answer.ok) return json({ mailbox: answer.mailbox });
  return json(answer.error === "own_name" ? { error: answer.error, name: answer.name } : { error: answer.error });
}

export async function gatewayMailLeaveHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const workspaceId = stringField(body, "workspaceId");
  const path = stringField(body, "path");
  const name = body.name === undefined ? undefined : stringField(body, "name");
  if (accessToken === null || workspaceId === null || path === null || name === null) return json({ error: "refused" });
  const answer = await ctx.runMutation(internal.functions.noteMail.leaveMailbox, {
    hashedAccessToken: await hashToken(accessToken),
    workspaceId,
    path,
    ...(name !== undefined ? { name } : {}),
  });
  return json(answer.ok ? { left: answer.left } : { error: "refused" });
}

export async function gatewayMailHandOverHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const workspaceId = stringField(body, "workspaceId");
  const name = stringField(body, "name");
  // The bot's other logins, as the workspace's object has them bound; absent is none.
  const fromGrants = body.fromGrants === undefined ? [] : stringArrayField(body, "fromGrants");
  if (accessToken === null || workspaceId === null || name === null || fromGrants === null || fromGrants.length > 50) return json({ error: "refused" });
  const answer = await ctx.runMutation(internal.functions.noteMail.handOverBotJoins, {
    hashedAccessToken: await hashToken(accessToken),
    workspaceId,
    name,
    fromGrants,
  });
  return json(answer.ok ? { moved: answer.moved } : { error: "refused" });
}

export async function gatewayMailGetHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const mailboxId = stringField(body, "mailboxId");
  if (accessToken === null || mailboxId === null) return json({ mailbox: null });
  const mailbox = await ctx.runQuery(internal.functions.noteMail.getMailbox, {
    hashedAccessToken: await hashToken(accessToken),
    mailboxId,
  });
  return json({ mailbox });
}

export async function gatewayMailReadHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const mailboxId = stringField(body, "mailboxId");
  const readThrough = stringField(body, "readThrough");
  if (accessToken !== null && mailboxId !== null && readThrough !== null) {
    await ctx.runMutation(internal.functions.noteMail.markMailRead, {
      hashedAccessToken: await hashToken(accessToken),
      mailboxId,
      readThrough,
    });
  }
  return json({ ok: true });
}

/** The mailboxes on a note that Tex background jobs joined (`functions/noteMail.ts` `jobMailboxes`). */
export async function gatewayMailJobsHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const workspaceId = stringField(body, "workspaceId");
  const path = stringField(body, "path");
  if (accessToken === null || workspaceId === null || path === null) return json({ mailboxes: [] });
  const mailboxes = await ctx.runQuery(internal.functions.noteMail.jobMailboxes, {
    hashedAccessToken: await hashToken(accessToken),
    workspaceId,
    path,
  });
  return json({ mailboxes });
}

/**
 * `POST /gateway/mail/tex` `{ accessToken, workspaceId, path, mailboxId, line? }` → `{ owner: personalWorkspaceId | null }`:
 * a line was sent to a person's own Tex on this note, so their Tex in mail is woken (`functions/noteMail.ts`
 * `askTexMail`). The token is the sender's; `null` answers every refusal alike.
 */
/** A seat wake's asks, `[{ at, from, writer }]`, 1 to 20 of short strings; null for anything else. */
function seatAsksField(value: unknown): Array<{ at: string; from: string; writer: string; attempt?: number }> | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 20) return null;
  const out: Array<{ at: string; from: string; writer: string }> = [];
  for (const each of value) {
    if (each === null || typeof each !== "object") return null;
    const { at, from, writer } = each as Record<string, unknown>;
    if (typeof at !== "string" || typeof from !== "string" || typeof writer !== "string") return null;
    if (at.length > 40 || from.length > 64 || writer.length > 64) return null;
    const { attempt } = each as Record<string, unknown>;
    if (attempt !== undefined && (typeof attempt !== "number" || !Number.isInteger(attempt) || attempt < 0 || attempt > 3)) return null;
    out.push({ at, from, writer, ...(typeof attempt === "number" && attempt > 0 ? { attempt } : {}) });
  }
  return out;
}

export async function gatewayMailTexHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const workspaceId = stringField(body, "workspaceId");
  const path = stringField(body, "path");
  // Whether a seat run's note is open only inside the workspace, asked before its answer is written.
  if (body.seatShareCheck === true) {
    if (workspaceId === null || path === null) return json({ workspaceOnly: false });
    const ids = await insideByRows(ctx, workspaceId, path);
    const workspaceOnly = ids !== null && (await ctx.runMutation(internal.functions.noteMail.askChatMail, { workspaceId, path, seatShareCheck: ids }));
    return json({ workspaceOnly: workspaceOnly === true });
  }
  // An ask to an executive assistant position Tex holds (SUPA-254): `{ workspaceId, path, seatOwner, since, asks }`, from
  // the workspace object that saved the lines, with no sender token; each ask is `{ at, from, writer }`, the line's time
  // and signer and the member whose line it is. `{ owner, mailboxId }` comes back.
  if (body.seatOwner !== undefined) {
    const seatOwner = stringField(body, "seatOwner");
    const since = typeof body.since === "number" ? body.since : null;
    const asks = seatAsksField(body.asks);
    if (workspaceId === null || path === null || seatOwner === null || since === null || asks === null) return json({ owner: null });
    const ids = await insideByRows(ctx, workspaceId, path);
    if (ids === null) return json({ owner: null });
    const seated = await ctx.runMutation(internal.functions.noteMail.askTexMail, {
      workspaceId,
      path,
      mailboxId: `mb_${randomOpaqueToken(8)}`,
      seat: { owner: seatOwner, since, ids, asks },
    });
    return json(seated === null || !("mailboxId" in seated) || seated.mailboxId === undefined ? { owner: null } : { owner: seated.owner, mailboxId: seated.mailboxId });
  }
  const accessToken = stringField(body, "accessToken");
  const mailboxId = stringField(body, "mailboxId");
  if (accessToken === null || workspaceId === null || path === null || mailboxId === null) return json({ owner: null });
  const asked = await ctx.runMutation(internal.functions.noteMail.askTexMail, {
    hashedAccessToken: await hashToken(accessToken),
    workspaceId,
    path,
    mailboxId,
    line: stringField(body, "line") ?? undefined,
  });
  return json({ owner: asked?.owner ?? null });
}

/**
 * `POST /gateway/mail/tex-seat` `{ accessToken, workspaceId, path }` → `{ mailboxId | null }`: a group chat's Tex
 * sent mail on this note unjoined, so the chat keeps a mailbox there and hears the reply (`functions/noteMail.ts`
 * `texSeatMailbox`). The token is the chat's own.
 */
export async function gatewayMailTexSeatHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const workspaceId = stringField(body, "workspaceId");
  const path = stringField(body, "path");
  if (accessToken === null || workspaceId === null || path === null) return json({ mailboxId: null });
  const mailboxId = await ctx.runMutation(internal.functions.noteMail.texSeatMailbox, {
    hashedAccessToken: await hashToken(accessToken),
    workspaceId,
    path,
    mailboxId: `mb_${randomOpaqueToken(8)}`,
  });
  return json({ mailboxId });
}

/**
 * `POST /gateway/mail/chat` `{ accessToken, workspaceId, path, mailboxId }` → `{ woken: boolean }`: someone replied on a
 * note a group chat's Tex mailed from, so the chat's check-in is brought forward with the reply's note (`functions/noteMail.ts`
 * `askChatMail`; the owner, 2026-11-29). The token is the replier's. `false` answers every refusal alike.
 */
export async function gatewayMailChatHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const workspaceId = stringField(body, "workspaceId");
  const path = stringField(body, "path");
  const mailboxId = stringField(body, "mailboxId");
  if (accessToken === null || workspaceId === null || path === null || mailboxId === null) return json({ woken: false });
  const woken = await ctx.runMutation(internal.functions.noteMail.askChatMail, {
    hashedAccessToken: await hashToken(accessToken),
    workspaceId,
    path,
    mailboxId,
  });
  return json({ woken });
}

/**
 * `POST /agent-texts/mail-runs/due` (the texting Worker's secret) `{ owner }` → `{ runs: [{ runId, accessToken,
 * workspaceId, path, mailboxId }] }`: the Tex-in-mail runs waiting for this personal workspace's person, each with a
 * texting session of theirs, or a seat run's bounded token (`functions/texMail.ts`). The plaintext tokens are made here and
 * returned once; only their hashes reach the database.
 */
export async function agentTexMailDueHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const owner = stringField(body, "owner");
  if (owner === null || owner.length > 64) return json({ runs: [] });
  const workspaceId = await ctx.runQuery(internal.functions.textingObjects.workspaceIdOf, { id: owner });
  const record = workspaceId === null ? null : await ctx.runQuery(internal.functions.textingObjects.recordFor, { workspaceId });
  // The person's own session, one for every run claimed here. Opened first: a run is claimed once, and must not be lost to
  // an object that did not answer. Somebody who gets none (paused, not a member) claims without one, and is refused there.
  const expiresAt = Date.now() + TEXTS_GRANT_TTL_MS;
  const own = record === null || record.paused || record.scopes.length === 0 ? null : await textsAhead(ctx, record.userId, expiresAt);
  if (own === null && record !== null && !record.paused && record.scopes.length > 0) return textsNotKept();
  const secrets: string[] = [];
  const runIds: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    secrets.push(objectSecret());
    runIds.push(`texmail_${randomOpaqueToken(16)}`);
  }
  const claimed = await ctx.runMutation(internal.functions.texMail.claimTexMailRuns, { ownerWorkspaceId: owner, runIds, secrets, ...(own === null ? {} : { own: { ...own.hashes, expiresAt } }) });
  const runs = await Promise.all(claimed.map(async ({ run: _id, token, kept, ...run }) => ({ ...run, accessToken: token === OWN_SESSION ? own!.accessToken : await boundToken(ctx, secrets[token]!, kept!) })));
  if (runs.every((run) => run.accessToken !== null)) return json({ runs });
  // A seat run its object did not take would be lost, claimed: all go back to waiting, and the Worker asks again.
  await ctx.runMutation(internal.functions.texMail.claimTexMailRuns, { ownerWorkspaceId: owner, runIds: [], secrets: [], giveBack: claimed.map(({ run }) => run) });
  return textsNotKept();
}
