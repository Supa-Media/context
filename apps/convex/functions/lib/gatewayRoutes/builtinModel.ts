import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { json, nullableStringField, stringField } from "../gatewayAuth";

/**
 * POST /gateway/builtin-model — may this turn spend the built-in model?
 *
 * Behind the gateway's own secret, with the person's access token as the second
 * proof, like `/gateway/binding`. A malformed body is answered like an unknown
 * token: `{ verdict: null }`. The decision is `functions/builtinModel.ts`.
 */
export async function gatewayBuiltinModelHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expected = nullableStringField(body, "expectedWorkspaceId");
  if (accessToken === null || !expected.ok) return json({ verdict: null });
  const verdict = await ctx.runMutation(internal.functions.builtinModel.startBuiltinTurn, {
    hashedAccessToken: await hashToken(accessToken),
    expectedWorkspaceId: expected.value,
    // Only `true` asks for the Try it exception; anything else is an ordinary turn.
    tryIt: body.tryIt === true,
    // Only `true` asks for a background job's turn; the mutation believes it from a chat's grant only.
    background: body.background === true,
    // Only `true` asks for the note-comments exception; the mutation believes it from the app's own grant only.
    noteRun: body.noteRun === true,
    // Only `true` is a model round's ask: counted once with its run's start (`startBuiltinTurn`).
    round: body.round === true,
    // Only `true` asks for the Lab note-run exception; the mutation believes it for a Tex developer's grant only.
    labRun: body.labRun === true,
  });
  return json({ verdict });
}

/** POST /gateway/builtin-model/usage — token counts for a finished turn, never text. */
export async function gatewayBuiltinUsageHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expected = nullableStringField(body, "expectedWorkspaceId");
  const count = (key: string) => (typeof body[key] === "number" ? (body[key] as number) : 0);
  if (accessToken === null || !expected.ok) return json({ recorded: false });
  const recorded = await ctx.runMutation(internal.functions.builtinModel.recordBuiltinUsage, {
    hashedAccessToken: await hashToken(accessToken),
    expectedWorkspaceId: expected.value,
    ...(typeof body.botReport === "string" ? { botReport: body.botReport } : {}),
    inputTokens: count("inputTokens"),
    outputTokens: count("outputTokens"),
    decisionTokens: count("decisionTokens"),
    cacheReadTokens: count("cacheReadTokens"),
    cacheWriteTokens: count("cacheWriteTokens"),
    // Absent means GLM; present but not a string is malformed, sent as "" so it is ignored rather than read as absent.
    model: body.model === undefined ? undefined : typeof body.model === "string" ? body.model : "",
    failed: body.failed === true,
    ms: count("ms"),
    tryIt: body.tryIt === true,
    background: body.background === true,
    noteRun: body.noteRun === true,
    labRun: body.labRun === true,
  });
  return json({ recorded });
}

/** POST /gateway/builtin-model/share — a run's spend so far as a share of its week (`spendShare`), for its note mail. */
export async function gatewayBuiltinShareHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expected = nullableStringField(body, "expectedWorkspaceId");
  if (accessToken === null || !expected.ok || !Array.isArray(body.parts)) return json({ share: null });
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  const parts = body.parts
    .filter((part): part is Record<string, unknown> => part !== null && typeof part === "object" && typeof (part as Record<string, unknown>).model === "string")
    .slice(0, 8)
    .map((part) => ({ model: String(part.model).slice(0, 120), input: num(part.input), output: num(part.output), cacheRead: num(part.cacheRead), cacheWrite: num(part.cacheWrite) }));
  const share = await ctx.runMutation(internal.functions.builtinModel.spendShare, { hashedAccessToken: await hashToken(accessToken), expectedWorkspaceId: expected.value, parts });
  return json({ share });
}
