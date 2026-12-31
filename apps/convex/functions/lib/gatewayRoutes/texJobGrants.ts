/**
 * Tex's own jobs over HTTP, behind the texting Worker's secret
 * (`functions/texJobGrants.ts`). Tex keeps the schedule and asks here only
 * when a job is due:
 *
 *  `userId` on grant and end is a users id or a personal workspace id (its
 *  owner); a shared workspace id is null, like an unknown one.
 *
 *  - `POST /agent-texts/jobs/grant` `{ userId, job, kind? }` →
 *    `{ grant: { accessToken, workspaceId, timeZone, phones } | null }`.
 *    `kind: "attention"`: a check-in grant that delivers pings, not a look.
 *  - `POST /agent-texts/jobs/end` `{ userId, job, accessToken?, texted?, kind? }` → `{ status }`.
 *    `accessToken`: the run that ended, so no other run's grant ends with it.
 *    `texted`: a check-in reached them (mailbox notices count as told).
 *    `kind: "attention"`: the run was no look, so the notices are left alone.
 *  - `POST /agent-texts/jobs/linked` `{ cursor }` → `{ people: [{ userId, timeZone }], cursor }`.
 *  - `POST /agent-texts/jobs/person` `{ phone }` → `{ person: { userId, timeZone } | null }`.
 *
 * None carries note text. The plaintext token is made at the mint and returned
 * once; only its hash is stored, in the person's object and here
 * (`accessHandOff/jobMint.ts`). 503 `connection_not_kept`: their object did not
 * take it, so no token is given and Tex asks again.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { endJobGrants, mintJobGrant } from "../accessHandOff/jobMint";
import { badRequest, json, stringField } from "../gatewayAuth";
import { isTexJob } from "../texJobGrant";

function userIdOf(body: Record<string, unknown>): string | null {
  const userId = stringField(body, "userId");
  return userId === null || userId.length > 64 ? null : userId;
}

/** A users id, or a personal workspace id as its owner; a shared workspace or anything else is null. */
async function normalizedUser(ctx: ActionCtx, raw: string): Promise<Id<"users"> | null> {
  return await ctx.runQuery(internal.functions.texJobGrants.resolveGrantUserId, { userId: raw });
}

export async function agentJobGrantHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const raw = userIdOf(body);
  if (raw === null || !isTexJob(body.job)) return badRequest();
  const userId = await normalizedUser(ctx, raw);
  if (userId === null) return json({ grant: null });
  const job = body.job;
  const kind = body.kind === "attention" && job === "heartbeat" ? { kind: "attention" as const } : {};
  const minted = await mintJobGrant(ctx, userId, async (token) => await ctx.runMutation(internal.functions.texJobGrants.grantTexJob, { userId, job, ...kind, token }));
  if (minted.status === "refused") return json({ grant: null });
  if (minted.status === "not_kept") return json({ error: "connection_not_kept" }, 503);
  const { grantId: _grantId, fresh: _fresh, ...grant } = minted.granted;
  return json({ grant: { ...grant, accessToken: minted.accessToken } });
}

export async function agentJobEndHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const raw = userIdOf(body);
  if (raw === null || !isTexJob(body.job)) return badRequest();
  const userId = await normalizedUser(ctx, raw);
  if (userId === null) return json({ status: "unknown" });
  const accessToken = stringField(body, "accessToken");
  if (body.accessToken !== undefined && accessToken === null) return badRequest();
  const { status, ended } = await ctx.runMutation(internal.functions.texJobGrants.endTexJob, {
    userId,
    job: body.job,
    ...(accessToken === null ? {} : { hashedAccessToken: await hashToken(accessToken) }),
    ...(body.texted === true ? { texted: true } : {}),
    ...(body.kind === "attention" && body.job === "heartbeat" ? { kind: "attention" as const } : {}),
  });
  await endJobGrants(ctx, userId, ended);
  return json({ status });
}

export async function agentJobLinkedHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const cursor = body.cursor === undefined || body.cursor === null ? null : stringField(body, "cursor");
  if (body.cursor !== undefined && body.cursor !== null && cursor === null) return badRequest();
  return json(await ctx.runQuery(internal.functions.texJobGrants.linkedPeople, { cursor }));
}

export async function agentJobPersonHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const phone = stringField(body, "phone");
  if (phone === null || phone.length > 32) return badRequest();
  return json({ person: await ctx.runQuery(internal.functions.texJobGrants.personOfPhone, { phone }) });
}
