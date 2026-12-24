/**
 * Display formatting for the console. Pure, so the awkward cases — a grant that
 * has never been used, a scope set nobody anticipated — are pinned by tests
 * rather than discovered in production.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * "4 minutes ago" / "2 hours ago" / "yesterday", matching the mockup's copy.
 *
 * Deliberately coarse: this is a reassurance signal ("something is using it"),
 * not an audit log. Future timestamps read as "just now" rather than producing
 * a negative duration when a client's clock runs ahead.
 */
export function relativeTime(timestamp: number, now: number): string {
  const delta = now - timestamp;
  if (delta < MINUTE) return "just now";
  if (delta < HOUR) {
    const minutes = Math.floor(delta / MINUTE);
    return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  }
  if (delta < DAY) {
    const hours = Math.floor(delta / HOUR);
    return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  }
  if (delta < 2 * DAY) return "yesterday";
  const days = Math.floor(delta / DAY);
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.floor(days / 365);
  return `${years} year${years === 1 ? "" : "s"} ago`;
}

/** "4 min ago", "2 h ago": the last day's times on a settings row, short enough to sit beside its button; `relativeTime` past a day. */
export function shortRelativeTime(timestamp: number, now: number): string {
  const delta = now - timestamp;
  if (delta < MINUTE || delta >= DAY) return relativeTime(timestamp, now);
  return delta < HOUR ? `${Math.floor(delta / MINUTE)} min ago` : `${Math.floor(delta / HOUR)} h ago`;
}

/** "used 4 min ago", or "never used". */
export function lastUsedLabel(lastUsedAt: number | undefined, now: number): string {
  if (lastUsedAt === undefined) return "never used";
  return `used ${shortRelativeTime(lastUsedAt, now)}`;
}

/**
 * Scopes → the access phrase beside a connected client.
 *
 * This is where a narrowed grant becomes visible after the fact, and it has to
 * answer the two questions somebody actually has about a client they connected
 * last month: **how much of my context can it see**, and **can it change
 * anything**. So the phrase carries both — "Team access only · read-only" is
 * two facts, and either one alone leaves the other unanswered.
 *
 * Reaching private notes is the distinction that matters most: `team` is named
 * people, never the public, and a client without the tier scope cannot see
 * anything the owner marked private. That is now a real per-grant fact rather
 * than a consequence of who approved, which is what makes this line worth
 * reading at all — it used to say "Full access" for every owner's client
 * because that was the only thing an owner's client could be.
 *
 * The vocabulary is not frozen, so anything unrecognised is printed raw rather
 * than folded into a reassuring summary. A scope this function cannot describe
 * is a scope it must not hide.
 */
const PRIVATE_SCOPES = new Set([
  "private",
  "context:private",
  "context.private",
  "*",
  "context:*",
  "context.*",
  "all",
]);
const TEAM_SCOPES = new Set(["team", "context:team", "context.team"]);
const READ_SCOPES = new Set(["read", "context:read", "context.read", "notes:read"]);
const WRITE_SCOPES = new Set(["write", "context:write", "context.write", "notes:write"]);
const CAPTURE_SCOPES = new Set(["capture", "context:capture", "context.capture"]);

/** What a client can do, in one phrase, or `null` if it asked for no operation. */
function describeOperations(scopes: readonly string[]): string | null {
  const canRead = scopes.some((scope) => READ_SCOPES.has(scope));
  const canWrite = scopes.some((scope) => WRITE_SCOPES.has(scope));
  const canCapture = scopes.some((scope) => CAPTURE_SCOPES.has(scope));
  if (canWrite) return canRead ? "read & write" : "write only";
  if (canRead) return canCapture ? "read & capture" : "read-only";
  if (canCapture) return "capture only";
  return null;
}

export function describeScopes(scopes: readonly string[]): string {
  if (scopes.length === 0) return "No scopes";

  const operations = describeOperations(scopes);
  const namesATier = scopes.some(
    (scope) => PRIVATE_SCOPES.has(scope) || TEAM_SCOPES.has(scope),
  );
  // Nothing here is vocabulary we own. Summarising it as a tier would be
  // inventing the one fact this line exists to report, so the raw strings go
  // out unchanged — exactly as they did before.
  if (operations === null && !namesATier) return scopes.join(" · ");

  const tier = scopes.some((scope) => PRIVATE_SCOPES.has(scope))
    ? "Full access"
    : "Team access only";

  // Every scope that reached none of the buckets above still gets said, so a
  // grant carrying something we cannot describe cannot look narrower than it is.
  const undescribed = scopes.filter(
    (scope) =>
      !PRIVATE_SCOPES.has(scope) &&
      !TEAM_SCOPES.has(scope) &&
      !READ_SCOPES.has(scope) &&
      !WRITE_SCOPES.has(scope) &&
      !CAPTURE_SCOPES.has(scope),
  );

  return [tier, operations, ...undescribed].filter((part) => part !== null).join(" · ");
}

/**
 * A grant's status pip. A revoked grant should not be on the list at all, but
 * if one arrives it reads as critical rather than fine.
 */
export function grantTone(status: string, lastUsedAt: number | undefined): "ok" | "warn" | "crit" {
  if (status !== "active") return "crit";
  // Matches the mockup: Notion AI is amber precisely because it has never been
  // used — an authorised client that has never connected is worth a second look.
  if (lastUsedAt === undefined) return "warn";
  return "ok";
}

/** Thousands separators without pulling in `Intl` formatting differences. */
export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

/** "@seyi" from "seyi"; leaves an already-prefixed name alone. */
export function atName(slug: string): string {
  return slug.startsWith("@") ? slug : `@${slug}`;
}

/**
 * The rail's status pip for a context. Storage that has never verified, or has
 * an error, is the thing worth surfacing at a glance.
 *
 * **`undefined` is `warn` here, and that is right for a context you are in**:
 * the console subscribes to a binding for every context this person is a member
 * of, so "no answer" means the binding is missing or unverified rather than
 * unasked. See `contextToneFor` for the one context where that inference does
 * not hold.
 */
export function contextTone(storageStatus: string | undefined): "ok" | "warn" | "crit" {
  if (storageStatus === undefined) return "warn";
  if (storageStatus === "connected") return "ok";
  if (storageStatus === "error") return "crit";
  return "warn";
}

/**
 * The pip a rail row actually gets, which is `contextTone` except on the pinned
 * context, where it is `neutral`.
 *
 * **The pinned context is the one row with no binding subscription behind it**
 * — `getStorageBinding` goes through `requireWorkspaceAccess` and there is no
 * membership row, so `useLiveConsoleData` deliberately does not ask. Feeding
 * that silence to `contextTone` reads it as "no binding" and returns `warn`,
 * which in the rail is an amber alarm meaning *this context's bucket is in
 * trouble* — drawn permanently, on somebody else's workspace, to every account
 * on the platform. The pip would have been wrong in the one direction a status
 * light must never be wrong in: alarming about nothing, forever, on a row the
 * person cannot act on.
 *
 * `neutral` is the honest answer twice over. Nothing was asked, so nothing is
 * known — and whether our bucket is reachable is not a fact this reader is
 * entitled to in the first place.
 *
 * A pure function rather than a branch inside the hook, and not for tidiness:
 * `capabilities.ts` records that a full sabotage sweep of the console found
 * **every** guard expressed as a pure module held and every guard expressed
 * inside a hook missed. This one was found by reading the diff rather than by a
 * test, which is the same lesson arriving the slow way.
 */
export function contextToneFor(options: {
  storageStatus: string | undefined;
  pinned?: boolean;
}): "ok" | "warn" | "crit" | "neutral" {
  if (options.pinned === true) return "neutral";
  return contextTone(options.storageStatus);
}
