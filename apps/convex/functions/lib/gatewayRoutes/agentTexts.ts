/**
 * `POST /agent-texts/*`: the texting assistant's calls, behind its own
 * secret (`AGENT_WORKER_SECRET`, see `lib/gatewayAuth.ts`).
 *
 * Split out of `http.ts`, which declares and registers both routes with the
 * `agentWorkerRoute` factory; that factory's secret check runs before any of
 * this. Every refusal is the same quiet shape, so the Worker (or whoever stole
 * its secret) learns nothing about which numbers are linked beyond what a text
 * from that number would be told anyway.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { isIsolatedPreview } from "../previewDeployment";
import { APP_ORIGIN_ENV_VAR, badRequest, json, randomOpaqueToken, stringField } from "../gatewayAuth";
import { isIsolatedPreview } from "../previewDeployment";
import { TEXTS_GRANT_TTL_MS, TEXTS_LINK_ROUTE } from "../../textLinks";
import type { SetupAnswer } from "../../textSetup";
import { SIGN_IN_LINK_ROUTE } from "../../textSignIn";
import { hashOneTimeCode } from "../oneTimeCodes";
import { newCode } from "../../phoneCodes";
import { nameFirstSetupOn, type Said } from "../textSetup/nameFirst";

/**
 * `POST /agent-texts/link` — `{ phone, code }` → `{ status: "linked", handle }`
 * or `{ status: "refused" }`.
 */
export async function agentTextsLinkHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const phone = stringField(body, "phone");
  const code = stringField(body, "code");
  if (phone === null || code === null || code.length > 32) return badRequest();
  const result: { status: "linked"; handle: string } | { status: "refused" } =
    await ctx.runMutation(internal.functions.textLinks.consumeLinkCode, {
      phone,
      hashedCode: await hashOneTimeCode("text-link", code.toUpperCase()),
    });
  return json(result);
}

/**
 * `POST /agent-texts/session` — `{ phone }` → a fresh grant for whoever linked
 * it, with the zone to answer in, or `{ status: "unlinked" }`. The plaintext token is returned once and
 * only its hash is stored.
 */
export async function agentTextsSessionHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const phone = stringField(body, "phone");
  if (phone === null) return badRequest();
  const accessToken = `cat_${randomOpaqueToken(32)}`;
  const status: "linked" | "unlinked" = await ctx.runMutation(
    internal.functions.textLinks.applyTextsGrant,
    {
      phone,
      hashedAccessToken: await hashToken(accessToken),
      // The hash of a value nobody was given: this grant has no refresh token,
      // and a constant here would make every texting grant refreshable by one
      // guess (same reasoning as `agentGrant.ts`).
      hashedRefreshToken: await hashToken(`unissued_${randomOpaqueToken(32)}`),
      expiresAt: Date.now() + TEXTS_GRANT_TTL_MS,
    },
  );
  if (status !== "linked") return json({ status });
  // Their clock, so a texted turn knows the time where they are (`localNow.js`).
  const timeZone: string = await ctx.runQuery(internal.functions.textLinks.textsTimeZone, { phone });
  // How their own Tex talks (`functions/texStyle.ts`): their instructions and progress updates, only what is set.
  const settings = await ctx.runQuery(internal.functions.texStyle.textsStyle, { phone });
  // Whose person object answers this phone's next text, once its texting is there (`functions/textingObjects.ts`).
  const personalWorkspaceId: string | null = await ctx.runMutation(internal.functions.textingObjects.sessionHint, { phone });
  return json({ status, accessToken, timeZone, ...settings, ...(personalWorkspaceId === null ? {} : { personalWorkspaceId }) });
}

/**
 * `POST /agent-texts/app-session` — `{ userId }` → the same answer as `session`, for an in-app chat (Tex's `worker/appChat.ts`):
 * a grant on the user's own personal workspace, named by its user id, with no phone. The user id is the control
 * plane's own (lowercase letters and digits); anything else is a bad request, never a lookup.
 */
export async function agentTextsAppSessionHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const userId = stringField(body, "userId");
  if (userId === null || userId.length > 64 || !/^[a-z0-9]+$/.test(userId)) return badRequest();
  const accessToken = `cat_${randomOpaqueToken(32)}`;
  const status: "linked" | "unlinked" = await ctx.runMutation(
    internal.functions.textLinks.applyAppTextsGrant,
    {
      userId,
      hashedAccessToken: await hashToken(accessToken),
      // The same as `session`: a refresh token nobody was given, so this grant cannot be refreshed.
      hashedRefreshToken: await hashToken(`unissued_${randomOpaqueToken(32)}`),
      expiresAt: Date.now() + TEXTS_GRANT_TTL_MS,
    },
  );
  if (status !== "linked") return json({ status });
  const timeZone: string = await ctx.runQuery(internal.functions.textLinks.textsTimeZoneOfUser, { userId });
  const settings = await ctx.runQuery(internal.functions.texStyle.textsStyleOfUser, { userId });
  // No personal-object hint: an app chat's turn runs in the gateway's chat object, not a person object (`appChat.ts`).
  return json({ status, accessToken, timeZone, ...settings });
}

/**
 * `POST /agent-texts/invite` — `{ phone }` → `{ status: "issued", url }`, the
 * sign-in link to text back to a phone nobody has linked, or
 * `{ status: "refused" }`. The token is in the URL once and only its hash is
 * stored; the URL is built here so the Worker needs no idea of the app's origin.
 */
export async function agentTextsInviteHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const phone = stringField(body, "phone");
  if (phone === null) return badRequest();
  const origin = textsLinkOrigin();
  if (origin === null) return json({ status: "refused" });
  const token = randomOpaqueToken(24);
  const status: "issued" | "refused" = await ctx.runMutation(
    internal.functions.textLinks.issueLinkInvite,
    { phone, hashedToken: await hashToken(token) },
  );
  return json(status === "issued" ? { status, url: `${origin}${TEXTS_LINK_ROUTE}/${token}` } : { status });
}

/**
 * `POST /agent-texts/setup` — `{ phone, candidate? }` → one step of setting
 * the phone up by text (`functions/textSetup.ts`). `candidate` is the one word
 * the person texted, never the message. A finished setup carries the new
 * workspace's console link. A creation that loses a race for the handle reads
 * as `taken`; any other failure is `not_eligible`, so the Worker falls back to
 * the sign-in link rather than saying the setup worked.
 *
 * Name first (`lib/textSetup/nameFirst.ts`): `flow: "name"`, `sms: true` for
 * a green text, and `said`, what the Worker cut out of the text, each part
 * held to its shape here: `word` (one word), `name` (a short name),
 * `introduced`, `yes`, and `code` (six digits, hashed here and never passed
 * on). Over SMS a fresh code is minted for every step; it is kept, as a keyed
 * hash, only when a picked handle waits on it, and only then texted back.
 */
export async function agentTextsSetupHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const phone = stringField(body, "phone");
  if (phone === null) return badRequest();
  const raw = body.candidate;
  if (raw !== undefined && (typeof raw !== "string" || raw.length === 0 || raw.length > 64)) return badRequest();
  const flow = body.flow;
  if (flow !== undefined && flow !== "name") return badRequest();
  const sms = body.sms;
  if (sms !== undefined && typeof sms !== "boolean") return badRequest();
  const said = await saidOf(phone, body.said);
  if (said === null) return badRequest();
  const code = flow === "name" && sms === true ? newCode() : undefined;
  let answer: SetupAnswer;
  try {
    answer = await ctx.runMutation(internal.functions.textSetup.answerSetupText, {
      phone,
      ...(raw === undefined ? {} : { candidate: raw }),
      ...(flow === undefined ? {} : { flow }),
      ...(said === undefined ? {} : { said }),
      ...(sms === true ? { sms } : {}),
      ...(code === undefined ? {} : { newCodeHash: await hashOneTimeCode("text-setup", `${phone}:${code}`) }),
    });
  } catch (error) {
    const code = (error as { data?: { code?: unknown } }).data?.code;
    if (code === "NAME_UNAVAILABLE") return json({ status: "rejected", reason: "taken" });
    console.log(JSON.stringify({ event: "text_setup_failed", code: typeof code === "string" ? code : "unexpected" }));
    return json({ status: "not_eligible" });
  }
  // The code goes back only to be texted to the number itself, and only when a pick waits on it.
  if (answer.status === "confirm" && code !== undefined) return json({ ...answer, code });
  if (answer.status !== "set_up") return json(answer);
  const origin = textsLinkOrigin();
  return json(origin === null ? answer : { ...answer, url: `${origin}/console/${answer.handle}` });
}

const SAID_KEYS = new Set(["word", "name", "introduced", "yes", "code"]);

/** `said` held to its shape, the code hashed; `undefined` when absent, `null` when malformed. */
async function saidOf(phone: string, raw: unknown): Promise<Said | undefined | null> {
  if (raw === undefined) return undefined;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const said = raw as Record<string, unknown>;
  if (Object.keys(said).some((key) => !SAID_KEYS.has(key))) return null;
  const { word, name, introduced, yes, code } = said;
  if (word !== undefined && (typeof word !== "string" || word.length === 0 || word.length > 64 || /\s/.test(word))) return null;
  if (name !== undefined && (typeof name !== "string" || name.length === 0 || name.length > 80)) return null;
  if (introduced !== undefined && typeof introduced !== "boolean") return null;
  if (yes !== undefined && typeof yes !== "boolean") return null;
  if (code !== undefined && (typeof code !== "string" || !/^[0-9]{6}$/.test(code))) return null;
  return {
    ...(word === undefined ? {} : { word }),
    ...(name === undefined ? {} : { name }),
    ...(introduced === true ? { introduced } : {}),
    ...(yes === true ? { yes } : {}),
    ...(code === undefined ? {} : { codeHash: await hashOneTimeCode("text-setup", `${phone}:${code}`) }),
  };
}

/**
 * `POST /agent-texts/ready` — `{ phone }` → `{ status: "ready", url }` once
 * the notes of a phone set up by text are ready, with a link that signs it in
 * and opens Google's connect card (`functions/textSignIn.ts`); else
 * `{ status: "waiting" }`, or `{ status: "gone" }` to stop asking. The token is
 * in the URL once and only its hash is stored.
 *
 * `steps: ["about_you"]`: the Worker can ask the short about-you before Gmail
 * (Tex onboarding A2 step 4; Tex's `worker/setupSteps.ts`). Where the
 * name-first setup runs (`nameFirstSetupOn`: staging and previews until the
 * first-session texts are signed off), a ready answer adds `next: "about_you"`,
 * and the Worker sends the link later, when Tex offers Gmail. Elsewhere the
 * answer is as before.
 */
export async function agentTextsReadyHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const phone = stringField(body, "phone");
  if (phone === null) return badRequest();
  const origin = textsLinkOrigin();
  if (origin === null) return json({ status: "gone" });
  const token = randomOpaqueToken(32);
  const answer: { status: "waiting" | "gone" } | { status: "ready"; next: string } = await ctx.runMutation(
    internal.functions.textSignIn.readyLink,
    { phone, tokenHash: await hashToken(token) },
  );
  if (answer.status !== "ready") return json(answer);
  const aboutYouFirst = Array.isArray(body.steps) && body.steps.includes("about_you") && nameFirstSetupOn();
  return json({ status: "ready", url: `${origin}${SIGN_IN_LINK_ROUTE}/${token}`, ...(aboutYouFirst ? { next: "about_you" } : {}) });
}

/**
 * `POST /agent-texts/gmail` — `{ phone }` → `{ status: "waiting" | "gone" }`
 * or `{ status: "connected", address, main, addresses, lastConnectAt, addingAt, doneAt }`
 * (the last four: signals for staying quiet until they're done): whether the Gmail Tex asked
 * for in the "notes are ready" text has connected, so the Worker can say so
 * itself (Dev2, 2026-10-20). The address is the person's own, texted only to
 * their own phone.
 */
export async function agentTextsGmailHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const phone = stringField(body, "phone");
  if (phone === null) return badRequest();
  return json(await ctx.runQuery(internal.functions.texHome.gmailFor, { phone }));
}

/**
 * `POST /agent-texts/vault-saved` — `{ phone, since, links? }` → `{ status: "waiting" | "gone" }`
 * or `{ status: "saved", savedAt }`: whether a login was saved on a link Tex
 * texted, so the Worker can carry the task on without a "done" from them.
 */
export async function agentTextsVaultSavedHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const phone = stringField(body, "phone");
  const since = body.since;
  if (phone === null || typeof since !== "number" || !Number.isFinite(since)) return badRequest();
  // The links the chat texted, by hashed token: the look is for those alone (`functions/vaultWatch.ts`).
  const links = body.links;
  if (links !== undefined && (!Array.isArray(links) || links.length > 5 || links.some((hash) => typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)))) return badRequest();
  return json(await ctx.runQuery(internal.functions.vaultWatch.savedSince, { phone, since, ...(links === undefined ? {} : { links: links as string[] }) }));
}

/** `POST /agent-texts/unlink` — `{ phone }` → `{ status: "unlinked" | "not_linked" }`. */
export async function agentTextsUnlinkHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const phone = stringField(body, "phone");
  if (phone === null) return badRequest();
  const status: "unlinked" | "not_linked" = await ctx.runMutation(
    internal.functions.textLinks.unlinkByPhone,
    { phone },
  );
  return json({ status });
}

/**
 * `POST /agent-texts/phones` — `{}` → `{ phones }`, every phone Tex may have a
 * chat with, for the new-number notice. The Worker still texts only a phone
 * whose own chat is on the old line.
 */
export async function agentTextsPhonesHandler(ctx: ActionCtx): Promise<Response> {
  const phones: string[] = await ctx.runQuery(internal.functions.textPhones.knownPhones, {});
  return json({ phones });
}

/** `POST /agent-texts/old-line` — `{}` → `{ mode, number, archiveOn }`, Tex's old number (`functions/texOldLine.ts`). */
export async function agentTextsOldLineHandler(ctx: ActionCtx): Promise<Response> {
  return json(await ctx.runQuery(internal.functions.texOldLine.oldLineForWorker, {}));
}

/**
 * The origin every texted link starts with. On an isolated preview with dev sign-in on, that is the preview's
 * `pr<N>.preview.context.lc` address (`TEXTS_LINK_ORIGIN`, set by `packages/sandbox/src/convex-env.mjs`), where a
 * tester signed in through Cloudflare Access already is; a sign-in on the workers.dev address does not carry over
 * (Billy, 2026-12-01). Everywhere else, and when it is unset or not https, the app's own origin.
 */
function appOrigin(): string | null {
  if (isIsolatedPreview()) {
    const link = httpsOrigin(process.env.TEXTS_LINK_ORIGIN);
    if (link !== null) return link;
  }
  return httpsOrigin(process.env[APP_ORIGIN_ENV_VAR]);
}

function httpsOrigin(raw: string | undefined): string | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * The origin of a link Tex texts. On an isolated preview, `TEXTS_LINK_ORIGIN`
 * (the `preview.context.lc` address a tester signs in through) when it is a
 * valid https URL; everywhere else it is ignored, and so is a malformed value
 * on a preview. Both fall back to `APP_ORIGIN`.
 */
function textsLinkOrigin(): string | null {
  const raw = process.env.TEXTS_LINK_ORIGIN;
  if (isIsolatedPreview() && typeof raw === "string" && raw.length > 0) {
    try {
      const url = new URL(raw);
      if (url.protocol === "https:") return url.origin;
    } catch {
      // Malformed: fall through to APP_ORIGIN.
    }
  }
  return appOrigin();
}
