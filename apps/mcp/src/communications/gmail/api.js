import { isCalendarDate } from "../../../../../packages/communications/src/index.js";

/** Where every Gmail REST call in this file goes. */
export const GMAIL_API_ORIGIN = "https://gmail.googleapis.com";

/** The Gmail system labels a folder name maps to. Spam and Trash are never here. */
export const FOLDER_LABEL_IDS = Object.freeze({ inbox: "INBOX", sent: "SENT" });

/**
 * The opt-in all-mail folder: every message in the mailbox except Spam, Trash
 * and Drafts, so mail a filter archived past the Inbox still lands on its day.
 * Off unless a connection's folders are exactly `["all"]`; the default stays
 * Inbox plus Sent.
 */
export const ALL_MAIL_FOLDER = "all";

/** True when the connection syncs all mail rather than named folders. */
export function syncsAllMail(folders) {
  return Array.isArray(folders) && folders.includes(ALL_MAIL_FOLDER);
}

/* -------------------------------------------------------------------------- */
/* Gmail search query — pure                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The `q` parameter for `messages.list`, scoped to the connection's folders
 * and, optionally, one calendar day.
 *
 * `-in:spam -in:trash` is written even though `in:inbox`/`in:sent` already
 * exclude both: Spam and Trash are excluded **unconditionally** in v1
 * (`docs/decisions/communications.md`), so this is asserted in the query
 * itself rather than left as something the folder list merely does not
 * mention.
 *
 * With the all-mail option (`folders: ["all"]`) there is no folder term at
 * all, and Drafts are excluded too: an unsent draft is not mail anyone got.
 *
 * @param {{folders: Array<"inbox"|"sent"|"all">, date?: string}} options
 */
export function buildDayQuery(options) {
  const folders = Array.isArray(options?.folders) && options.folders.length ? options.folders : ["inbox", "sent"];
  const terms = syncsAllMail(folders)
    ? ["-in:spam", "-in:trash", "-in:drafts"]
    : [folderTermOf(folders), "-in:spam", "-in:trash"];
  if (options?.date) {
    if (!isCalendarDate(options.date)) throw new TypeError(`not a calendar date: ${options.date}`);
    const start = Math.floor(Date.parse(`${options.date}T00:00:00.000Z`) / 1000);
    const end = start + 24 * 60 * 60;
    terms.push(`after:${start}`, `before:${end}`);
  }
  return terms.join(" ");
}

function folderTermOf(folders) {
  const folderTerm = folders.map((folder) => `in:${folder}`).join(" OR ");
  return folders.length > 1 ? `(${folderTerm})` : folderTerm;
}

/* -------------------------------------------------------------------------- */
/* Gmail REST calls — the only I/O in this file                               */
/* -------------------------------------------------------------------------- */

/** A Gmail API call that failed, classified just enough for the caller to react. */
export class GmailApiError extends Error {
  constructor(status, message, details = {}) {
    super(message);
    this.name = "GmailApiError";
    this.status = status;
    this.reason = typeof details.reason === "string" ? details.reason : undefined;
    this.googleStatus = typeof details.googleStatus === "string" ? details.googleStatus : undefined;
    /** When Google said the limit lifts ("Retry after <time>"), in epoch ms. */
    this.retryAfterAt = Number.isFinite(details.retryAfterAt) ? details.retryAfterAt : undefined;
    /** Which kind of call met it (`callKind`): a fixed word, never a path. */
    this.call = typeof details.call === "string" ? details.call : undefined;
  }
}

/** `history.list` answered 404: the cursor is too old and a full reconcile is needed. */
export class GmailHistoryExpiredError extends GmailApiError {
  constructor() {
    super(404, "Gmail's history cursor has expired; a full reconcile is required.");
    this.name = "GmailHistoryExpiredError";
  }
}

/**
 * How a call Google asked to slow down is retried before it fails the pass.
 *
 * Google's own advice for `rateLimitExceeded`, `userRateLimitExceeded` and a
 * 429 is to back off and try again; a pass that gave up on the first one
 * stopped the whole account for fifteen minutes or more over a limit measured
 * in seconds. Three retries, honouring `Retry-After` up to a bound, then the
 * pass fails and the sweep's backoff takes over. `dailyLimitExceeded` and
 * `quotaExceeded` are not retried: waiting seconds does not refill a day.
 * Mutable only so the tests can make the waits instant.
 */
export const gmailRetry = {
  delaysMs: [2_000, 8_000, 30_000],
  maxRetryAfterMs: 30_000,
  /**
   * The least time between two calls on one access token. Google's per-user
   * limit is 250 quota units a second and a message read costs five, so a
   * pass that read a backlog back to back (a long history walk, a repaired
   * day older than the message cache) ran into it, failed after its retries,
   * and started over on the next pass: a mailbox that never caught up
   * (production, 2026-10-19). Twenty calls a second stays well under it.
   */
  minGapMs: 50,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * When each access token last called Gmail, for `minGapMs`, keyed by a digest
 * of the token and never by the token.
 *
 * This Map is module scope, so it outlives the request that minted the
 * credential, in an isolate the runtime reuses across tenants, and
 * `docs/decisions/storage-and-credentials.md` ("Never cache a decrypted
 * credential across requests") forbids keeping one that long. A digest paces
 * the same token onto the same lane and leaves nothing usable behind, which
 * is what lets this module keep the promise its Chat sibling states in full:
 * the token goes nowhere but the one `Authorization` header it is used for.
 * Bounded: a token lives an hour, and the map is cleared past 200 lanes.
 */
const lastCallAt = new Map();

/** The lanes being paced, for the test that proves none of them is a credential. */
export function pacingLanes() {
  return [...lastCallAt.keys()];
}

/** The lane a token paces on: its SHA-256, so the map holds no credential. */
async function laneFor(accessToken) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(accessToken)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function pace(accessToken) {
  // Awaited first: what follows reads and writes one lane without yielding, so
  // two calls on one token queue behind each other rather than read the same gap.
  const lane = await laneFor(accessToken);
  const now = Date.now();
  const wait = (lastCallAt.get(lane) ?? -Infinity) + gmailRetry.minGapMs - now;
  if (lastCallAt.size > 200) lastCallAt.clear();
  lastCallAt.set(lane, now + Math.max(0, wait));
  if (wait > 0) await gmailRetry.sleep(wait);
}

const RETRYABLE_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded"]);

function retryable(status, details) {
  if (status === 429) return details.reason !== "dailyLimitExceeded" && details.reason !== "quotaExceeded";
  return status === 403 && RETRYABLE_REASONS.has(details.reason ?? "");
}

function retryAfterMs(response) {
  const raw = response.headers?.get?.("retry-after");
  const seconds = raw === null || raw === undefined ? NaN : Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1000, gmailRetry.maxRetryAfterMs) : undefined;
}

/**
 * The retries a person waits on: a live search, read or reply asked by an AI
 * mid-answer gets one short retry, not the sync's 40 seconds of them, so a
 * slow Gmail fails over to the synced notes inside the gateway's wait
 * (2026-10-20). A sync pass has no one waiting and keeps `gmailRetry`.
 */
export const LIVE_RETRY_MS = [500];

export async function gmailFetch(fetchImpl, accessToken, path, params, { delaysMs = gmailRetry.delaysMs } = {}) {
  const url = new URL(`${GMAIL_API_ORIGIN}${path}`);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null) continue;
    // A list repeats its key, as `metadataHeaders` must.
    for (const each of Array.isArray(value) ? value : [value]) url.searchParams.append(key, String(each));
  }
  for (let attempt = 0; ; attempt += 1) {
    // A retry has already waited its seconds.
    if (attempt === 0) await pace(accessToken);
    const response = await fetchImpl(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });
    if (response.ok) return response.json();
    const details = await safeGoogleErrorDetails(response);
    // A lockout Google dates past the longest wait here is not retried: seconds
    // of retries cannot outlast it, and the pass that fails records when it ends.
    const lockedOut = details.retryAfterAt !== undefined && details.retryAfterAt - Date.now() > gmailRetry.maxRetryAfterMs;
    if (attempt < delaysMs.length && !lockedOut && retryable(response.status, details)) {
      await gmailRetry.sleep(Math.min(retryAfterMs(response) ?? delaysMs[attempt], Math.max(...delaysMs)));
      continue;
    }
    throw gmailError(response.status, path, details);
  }
}

function gmailError(status, path, details) {
  // A 404 IS NOT UNIVERSALLY A HISTORY GAP, and this used to say it was.
  // `history.list` answering 404 means the cursor expired and the only
  // correct answer is a full reconcile; `messages.get` answering 404 means
  // one message was deleted between being listed and being fetched, which
  // is an ordinary Tuesday in a live mailbox, and `attachments.get`
  // answering 404 means one file is gone. Mapping all three to
  // `GmailHistoryExpiredError` made a deleted message either abort the whole
  // sync or — if a caller reacted to the type the way the class name tells
  // it to — trigger a needless 90-day reconcile, once per deletion, forever.
  // Only `listHistoryPage` promotes a 404 now, at its own call site.
  return new GmailApiError(status, `Gmail answered ${path} with ${status}`, { ...details, call: callKind(path) });
}

/** The kind of call a path is, as a word the health report may print. */
function callKind(path) {
  if (/\/attachments\//.test(path)) return "attachmentsGet";
  if (/\/messages\/[^/]+$/.test(path)) return "messagesGet";
  if (path.endsWith("/messages")) return "messagesList";
  if (path.endsWith("/history")) return "history";
  if (path.endsWith("/profile")) return "profile";
  if (path.endsWith("/watch")) return "watch";
  return "other";
}

/**
 * "User-rate limit exceeded.  Retry after 2026-10-20T13:45:12.345Z": the time
 * Google's message names, when it names one. Google locks a mailbox out for
 * minutes at a time after sustained overuse, longer than any Retry-After.
 */
function retryAfterFromMessage(message) {
  const match = typeof message === "string" ? /Retry after (\d{4}-\d{2}-\d{2}T[\d:.]+Z)/.exec(message) : null;
  const at = match ? Date.parse(match[1]) : NaN;
  return Number.isFinite(at) ? at : undefined;
}

export async function safeGoogleErrorDetails(response) {
  try {
    const type = response.headers?.get?.("content-type") ?? "";
    if (!type.toLowerCase().includes("application/json")) return {};
    // Read once, as text, then parsed: a Response body can be read only once, and a second read throws.
    const body = JSON.parse(await response.text());
    const error = body && typeof body === "object" ? body.error : undefined;
    if (!error || typeof error !== "object") return {};
    const reasons = Array.isArray(error.errors)
      ? error.errors
          .map((entry) => entry?.reason)
          .filter((reason) => typeof reason === "string" && reason.length > 0)
      : [];
    return {
      reason: reasons[0],
      googleStatus: typeof error.status === "string" ? error.status : undefined,
      retryAfterAt: retryAfterFromMessage(error.message),
    };
  } catch {
    return {};
  }
}

/** One page of message ids matching `query`. */
export async function listMessageIds({ fetchImpl, accessToken, query, pageToken, maxResults = 100, delaysMs }) {
  const body = await gmailFetch(
    fetchImpl,
    accessToken,
    "/gmail/v1/users/me/messages",
    { q: query, pageToken, maxResults },
    delaysMs ? { delaysMs } : {},
  );
  return {
    ids: (body.messages ?? []).map((entry) => String(entry.id)),
    nextPageToken: body.nextPageToken,
    resultSizeEstimate: Number.isFinite(body.resultSizeEstimate) ? body.resultSizeEstimate : 0,
  };
}

/** Every message id matching `query`, fully paginated. Bounded so a runaway query cannot loop forever. */
export async function listAllMessageIds({ fetchImpl, accessToken, query, maxPages = 50 }) {
  const ids = [];
  let pageToken;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await listMessageIds({ fetchImpl, accessToken, query, pageToken });
    ids.push(...result.ids);
    if (!result.nextPageToken) break;
    pageToken = result.nextPageToken;
  }
  return ids;
}

/** One message, in full — the only shape that carries a body and headers. */
export async function getMessage({ fetchImpl, accessToken, id, delaysMs }) {
  return gmailFetch(fetchImpl, accessToken, `/gmail/v1/users/me/messages/${encodeURIComponent(id)}`, {
    format: "full",
  }, delaysMs ? { delaysMs } : {});
}

/** One message's headers and snippet, without its body: what a search result shows. */
export async function getMessageHeaders({ fetchImpl, accessToken, id, delaysMs }) {
  return gmailFetch(fetchImpl, accessToken, `/gmail/v1/users/me/messages/${encodeURIComponent(id)}`, {
    format: "metadata",
    metadataHeaders: ["From", "To", "Subject", "Date"],
  }, delaysMs ? { delaysMs } : {});
}

/** One thread's messages with their labels and dates, no headers and no body: who started it (Tex's look-ahead). */
export async function getThreadLabels({ fetchImpl, accessToken, id, delaysMs = LIVE_RETRY_MS }) {
  return gmailFetch(fetchImpl, accessToken, `/gmail/v1/users/me/threads/${encodeURIComponent(id)}`, {
    format: "minimal",
  }, { delaysMs });
}

/** The headers a reply in the same thread needs: its Message-ID, References and Subject. */
export async function getReplyHeaders({ fetchImpl, accessToken, id, delaysMs = LIVE_RETRY_MS }) {
  return gmailFetch(fetchImpl, accessToken, `/gmail/v1/users/me/messages/${encodeURIComponent(id)}`, {
    format: "metadata",
    metadataHeaders: ["Message-ID", "References", "Subject"],
  }, { delaysMs });
}

/**
 * One message, or `null` if Gmail no longer has it.
 *
 * Every other failure still throws. A 404 here is the mailbox having moved on
 * between a list and a fetch — a message deleted, or moved to Trash, in the
 * seconds between — and it is the single most common transient a sync of a
 * live mailbox meets. It is **not** an expired history cursor, and the two
 * were the same exception until a review pointed the difference out: see
 * `gmailFetch`.
 */
export async function getMessageOrNull({ fetchImpl, accessToken, id, delaysMs }) {
  try {
    return await getMessage({ fetchImpl, accessToken, id, delaysMs });
  } catch (error) {
    // `GmailHistoryExpiredError` is EXCLUDED rather than caught by inheritance
    // — it extends `GmailApiError` with status 404, so a plain
    // `instanceof GmailApiError && status === 404` would swallow it. It cannot
    // arise here (only `listHistoryPage` raises one), and swallowing an
    // impossible error is how a narrowing like this stops being provable: with
    // it caught, re-widening `gmailFetch` to promote every 404 again failed no
    // test at all, because this handler absorbed the difference.
    if (error instanceof GmailHistoryExpiredError) throw error;
    if (error instanceof GmailApiError && error.status === 404) return null;
    throw error;
  }
}

/** The mailbox's current `historyId` — the cursor a fresh backfill or reconcile starts from. */
export async function getProfileHistoryId({ fetchImpl, accessToken }) {
  const body = await gmailFetch(fetchImpl, accessToken, "/gmail/v1/users/me/profile", {});
  return String(body.historyId ?? "");
}

/**
 * One page of `history.list`. Throws `GmailHistoryExpiredError` on a 404,
 * which is Gmail's documented signal that `startHistoryId` is too old — the
 * gap `docs/decisions/communications.md` names, whose only correct answer is
 * a full reconcile.
 */
/**
 * Does a history record's message belong in the connection's days?
 *
 * `messageAdded` names every message the mailbox gained: a draft saved on
 * every keystroke pause, spam, a chat, mail a filter archived. None of those
 * is on a day `buildDayQuery` lists, and each one used to cost a full fetch
 * and a whole day's rebuild. The record carries the message's labels, so this
 * keeps only mail in one of the connection's folders and out of Spam, Trash
 * and Drafts. A record with no labels is kept: unsure means rebuild.
 */
function inConnectionFolders(message, folders) {
  if (!Array.isArray(message?.labelIds)) return true;
  const labels = new Set(message.labelIds);
  if (labels.has("SPAM") || labels.has("TRASH") || labels.has("DRAFT")) return false;
  if (syncsAllMail(folders)) return true;
  const wanted = (Array.isArray(folders) && folders.length ? folders : ["inbox", "sent"])
    .map((folder) => FOLDER_LABEL_IDS[folder])
    .filter(Boolean);
  return wanted.some((label) => labels.has(label));
}

export async function listHistoryPage({ fetchImpl, accessToken, startHistoryId, pageToken, folders }) {
  let body;
  try {
    body = await gmailFetch(fetchImpl, accessToken, "/gmail/v1/users/me/history", {
      startHistoryId,
      historyTypes: "messageAdded",
      pageToken,
    });
  } catch (error) {
    // THIS is the one call site where a 404 means the cursor expired, so this
    // is the one place that promotes it. See `gmailFetch` for why that is not
    // done there any more.
    if (error instanceof GmailApiError && error.status === 404) throw new GmailHistoryExpiredError();
    throw error;
  }
  const ids = new Set();
  let lastRecordId;
  for (const record of body.history ?? []) {
    if (record?.id !== undefined) {
      const id = String(record.id);
      if (lastRecordId === undefined || historyIdIsAfter(id, lastRecordId)) lastRecordId = id;
    }
    for (const added of record.messagesAdded ?? []) {
      if (added?.message?.id && inConnectionFolders(added.message, folders)) ids.add(String(added.message.id));
    }
  }
  return {
    messageIds: ids,
    nextPageToken: body.nextPageToken,
    historyId: body.historyId,
    lastRecordId,
  };
}

/**
 * Is `a` a later history id than `b`?
 *
 * Compared as decimal digit strings — length first, then lexicographically —
 * rather than through `Number`. A Gmail `historyId` is an unsigned 64-bit
 * value delivered as a string, and the ones large enough to lose precision as
 * a double are exactly the ones nobody would notice going wrong.
 */
function historyIdIsAfter(a, b) {
  const left = String(a).replace(/^0+(?=\d)/, "");
  const right = String(b).replace(/^0+(?=\d)/, "");
  if (left.length !== right.length) return left.length > right.length;
  return left > right;
}

/**
 * Every message id added since `startHistoryId`, and where to resume.
 *
 * **`history.list` returns the MAILBOX'S CURRENT `historyId` on every page**,
 * not a per-page cursor. A walk that stops at `maxPages` and reports that
 * value tells its caller "you are caught up" while holding only the first N
 * pages — and everything after them is then skipped forever, silently, with no
 * gap signalled. That is the one failure mode in this whole path that loses
 * somebody's mail without saying so, and a mailbox whose cursor is weeks old
 * is precisely where it fires.
 *
 * So a truncated walk says `truncated: true` and carries `lastRecordId`: the
 * id of the last history *record* it actually walked, which is a valid
 * `startHistoryId` for the next call and covers exactly the records collected
 * here. Resuming from it is what makes a truncated pass make progress rather
 * than repeat itself. `historyId` still reports the mailbox head, because a
 * caller that reached the end wants it — but a caller must consult
 * `truncated` before believing it.
 */
export async function listAllHistory({ fetchImpl, accessToken, startHistoryId, folders, maxPages = 50 }) {
  const messageIds = new Set();
  let pageToken;
  let historyId = startHistoryId;
  let lastRecordId;
  let truncated = false;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await listHistoryPage({ fetchImpl, accessToken, startHistoryId, pageToken, folders });
    for (const id of result.messageIds) messageIds.add(id);
    if (result.historyId) historyId = result.historyId;
    if (
      result.lastRecordId !== undefined &&
      (lastRecordId === undefined || historyIdIsAfter(result.lastRecordId, lastRecordId))
    ) {
      lastRecordId = result.lastRecordId;
    }
    if (!result.nextPageToken) break;
    pageToken = result.nextPageToken;
    if (page + 1 >= maxPages) truncated = true;
  }
  return { messageIds, historyId, truncated, lastRecordId };
}

