import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Id } from "../../_generated/dataModel";
import { isIsolatedPreview } from "./previewDeployment";
import { isIsolatedStaging } from "./otpBypass";

/**
 * Sign-in alerts step 2 (SUPA-5, `projects/sign-in-alerts/about.md` in @supa):
 * a server-issued device id on each sign-in, so Context's own alert fires only
 * for a device this account has not signed in from in the last 90 days.
 *
 * The privacy conditions (Billy's sign-off, 2026-12-04), each held here and
 * proven in `__tests__/signInDevices.test.ts`:
 *
 *  - The id is opaque: 32 random bytes minted on the server (`newDeviceId`),
 *    never derived from a user agent or an address. A client that offers an
 *    id the server never issued gets a new one instead.
 *  - Only its SHA-256 is stored (`signInDevices.hashedDevice`), and no query,
 *    mutation or alert returns that hash or the id. The web keeps it in an
 *    httpOnly cookie the router sets (`infra/router/src/signInDevice.ts`),
 *    scoped to the one path that reports it; the phone app keeps it in the
 *    OS keychain or keystore. Tex, connectors and analytics never get it.
 *  - It expires 90 days after its last sign-in, and on sign out everywhere,
 *    "This wasn't me" and account deletion.
 *  - Account › Signed in shows a coarse label ("Chrome on Mac"), never the id.
 *  - `SIGN_IN_DEVICES` is `off` (the default; production deploys `observe`) or `observe`
 *    (ids recorded silently, alerts exactly as before: the observe week) or
 *    `alerts` (a phone sign-in from a known device is not mailed). Alerts go on
 *    only with the owners' yes; a preview and staging default to `alerts` to prove it.
 */

export const DEVICE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
/** Devices one account keeps; past it, the one longest unseen is forgotten. */
export const MAX_DEVICES = 50;
/** How long after a phone sign-in its device has to report before the alert goes anyway. */
export const REPORT_GRACE_MS = 2 * 60 * 1000;
/** A device id as `newDeviceId` writes it: 32 bytes, base64url, no padding. */
export const DEVICE_ID = /^[A-Za-z0-9_-]{43}$/;
/** A label: a few plain words, like "Chrome on Mac" or "Context app on iPhone". */
const LABEL = /^[A-Za-z]+(?: [A-Za-z]+){0,5}$/;

export type DeviceMode = "off" | "observe" | "alerts";

/**
 * What `SIGN_IN_DEVICES` says, off unless set. A preview and staging prove the
 * whole path, so they default to alerts: staging is where a staff phone signs in
 * twice for QA (Bug Basher, 2026-12-09). Production stays off until the owners' yes.
 */
export function deviceMode(env: Record<string, string | undefined> = process.env): DeviceMode {
  const value = env.SIGN_IN_DEVICES;
  if (value === "off" || value === "observe" || value === "alerts") return value;
  return isIsolatedPreview(env) || isIsolatedStaging(env) ? "alerts" : "off";
}

/** A new device id. Web Crypto randomness: run it in an action or the router, never a deterministic mutation. */
export function newDeviceId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The label as given when it is a few plain words, else "Unknown device". */
export function cleanLabel(label: string): string {
  const trimmed = label.trim().replace(/\s+/g, " ");
  return trimmed.length <= 40 && LABEL.test(trimmed) ? trimmed : "Unknown device";
}

/**
 * Record that the session `sessionId` signed in from the device whose id
 * hashes to `offered` (when the server issued it before) or else to `minted`.
 * Returns which one was used.
 */
export async function recordDevice(
  ctx: MutationCtx,
  { userId, sessionId, offered, minted, label, now = Date.now() }: {
    userId: Id<"users">;
    sessionId: Id<"authSessions">;
    offered: string | null;
    minted: string;
    label: string;
    now?: number;
  },
): Promise<"offered" | "minted"> {
  // An id is accepted only if this server issued it: some account still has
  // it. Anything else, a client's own invention included, is replaced.
  const issued = offered !== null &&
    (await ctx.db.query("signInDevices").withIndex("by_device", (q) => q.eq("hashedDevice", offered)).first()) !== null;
  const hashedDevice = issued ? offered : minted;
  const row = await ctx.db
    .query("signInDevices")
    .withIndex("by_user_device", (q) => q.eq("userId", userId).eq("hashedDevice", hashedDevice))
    .first();
  const fields = { label, lastSeenAt: now, sessionId, expiresAt: now + DEVICE_TTL_MS };
  if (row !== null && row.expiresAt > now) {
    await ctx.db.patch(row._id, fields);
  } else {
    if (row !== null) await ctx.db.delete(row._id);
    await ctx.db.insert("signInDevices", { userId, hashedDevice, firstSeenAt: now, firstSessionId: sessionId, ...fields });
    // A caller reporting new devices in a loop only ever holds MAX_DEVICES rows: the longest unseen go first.
    const all = await ctx.db.query("signInDevices").withIndex("by_user", (q) => q.eq("userId", userId)).take(MAX_DEVICES + 10);
    const oldest = all.sort((a, b) => a.lastSeenAt - b.lastSeenAt).slice(0, Math.max(0, all.length - MAX_DEVICES));
    for (const row of oldest) await ctx.db.delete(row._id);
  }
  return issued ? "offered" : "minted";
}

/**
 * Whether every session this account made around a phone sign-in at `at`
 * came from a device it already knew. A session with no device report, or
 * one whose device is new (this session was its first), is not: that
 * sign-in is alerted.
 */
export async function signedInFromKnownDevices(ctx: QueryCtx, userId: Id<"users">, at: number): Promise<boolean> {
  const sessions = await ctx.db
    .query("authSessions")
    .withIndex("userId", (q) => q.eq("userId", userId))
    .collect();
  const around = sessions.filter((s) => s._creationTime >= at - 5_000 && s._creationTime <= at + REPORT_GRACE_MS);
  if (around.length === 0) return false;
  for (const session of around) {
    const device = await ctx.db
      .query("signInDevices")
      .withIndex("by_session", (q) => q.eq("sessionId", session._id))
      .first();
    if (device === null || device.userId !== userId || device.firstSessionId === session._id) return false;
  }
  return true;
}

/** Each live session's device label, for Account › Signed in. */
export async function deviceLabelsOf(ctx: QueryCtx, userId: Id<"users">): Promise<Map<string, string>> {
  const rows = await ctx.db
    .query("signInDevices")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(200);
  return new Map(rows.map((row) => [row.sessionId as string, row.label]));
}

/** Forget every device this account knows, except the one `keep` signed in from. */
export async function forgetDevices(ctx: MutationCtx, userId: Id<"users">, keep: Id<"authSessions"> | null): Promise<void> {
  const rows = await ctx.db
    .query("signInDevices")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of rows) if (row.sessionId !== keep) await ctx.db.delete(row._id);
}
