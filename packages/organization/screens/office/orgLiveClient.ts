/**
 * The app's side of the live office read (`apps/mcp/src/http/orgLiveRoute.js`): `POST /@<slug>/files/org-live` with
 * the console's own grant, for the session's own workspace. With no window it is the office now; with `{from, to}`
 * (epoch ms, at most 48 hours, inside the last 30 days) a replay. The gateway decides what the reader may see; this
 * file only sends, and reads the answer field by field so a malformed row is dropped rather than drawn.
 */
import { postDataSync } from "@context/organization/host/start";
import type { OrgLiveBot, OrgLivePosition, OrgLiveSnapshot, OrgLiveSpending, OrgLiveStatus } from "./officeModel";
import type { OrgReplay, ReplayBot, ReplayEvent } from "./officeReplay";

export const ORG_LIVE_PATH = "/files/org-live";
/** The live office is asked again every minute. */
export const LIVE_EVERY_MS = 60_000;
/** After a failed ask, try again sooner: 10s, 20s, 40s, then every minute. */
export function nextLiveAskMs(failures: number): number {
  return failures <= 0 ? LIVE_EVERY_MS : Math.min(LIVE_EVERY_MS, 10_000 * 2 ** (failures - 1));
}
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const STATUSES: readonly OrgLiveStatus[] = ["online", "idle", "paused", "offline", "never"];

/** `POST /@slug/files/org-live` on the gateway that serves `mcpEndpoint`, or null. */
export function orgLiveUrl(mcpEndpoint: string, slug: string | null | undefined): string | null {
  if (typeof slug !== "string" || !SLUG.test(slug)) return null;
  let parsed: URL;
  try {
    parsed = new URL(mcpEndpoint);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return `${parsed.origin}/@${slug}${ORG_LIVE_PATH}`;
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
const time = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const idOrNull = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

function readPosition(row: unknown): OrgLivePosition | null {
  if (!isObject(row) || typeof row.id !== "string" || row.id === "") return null;
  const owed = isObject(row.obligations) ? row.obligations : {};
  let holder: OrgLivePosition["holder"] = null;
  const held = row.holder;
  if (isObject(held) && typeof held.handle === "string" && held.handle !== "") {
    const kind = held.kind === "bot" ? "bot" : "human";
    const status = STATUSES.find((s) => s === held.status);
    const name = typeof held.name === "string" && held.name.trim() !== "" ? held.name.trim() : undefined;
    holder = { handle: held.handle, kind, ...(kind === "bot" && status !== undefined ? { status } : {}), ...(name === undefined ? {} : { name }) };
  }
  return {
    id: row.id,
    title: typeof row.title === "string" && row.title !== "" ? row.title : null,
    areas: Array.isArray(row.areas) ? row.areas.filter((a): a is string => typeof a === "string") : [],
    parent: idOrNull(row.parent),
    holder,
    obligations: {
      open: count(owed.open),
      working: count(owed.working),
      waiting: count(owed.waiting),
      overdue: count(owed.overdue),
      ...(typeof owed.closed7d === "number" ? { closed7d: count(owed.closed7d) } : {}),
      ...(time(owed.oldestAt) === null ? {} : { oldestAt: time(owed.oldestAt) }),
    },
    ...(Array.isArray(row.assists) && row.assists.some((a) => typeof a === "string" && a !== "")
      ? { assists: row.assists.filter((a): a is string => typeof a === "string" && a !== "") }
      : {}),
  };
}

function readMail(row: unknown): { from: string | null; to: string; at: number } | null {
  if (!isObject(row) || typeof row.to !== "string" || row.to === "") return null;
  const at = time(row.at);
  return at === null ? null : { from: idOrNull(row.from), to: row.to, at };
}

function readSpending(value: unknown): OrgLiveSpending | { readonly unread: true } | null {
  if (!isObject(value)) return null;
  if (value.unread === true) return { unread: true };
  const paidUsd = value.paidUsd;
  if (typeof paidUsd !== "number" || !Number.isFinite(paidUsd) || paidUsd < 0) return null;
  const totalUsd = value.totalUsd === null ? null : typeof value.totalUsd === "number" && Number.isFinite(value.totalUsd) && value.totalUsd >= 0 ? value.totalUsd : undefined;
  return totalUsd === undefined ? null : { totalUsd, paidUsd };
}

/** The office now, from a served answer; null for no answer, one not served, or one without its time. */
export function readOrgLive(body: unknown): OrgLiveSnapshot | null {
  if (!isObject(body) || body.served !== true) return null;
  const at = time(body.at);
  if (at === null || !Array.isArray(body.positions)) return null;
  const spending = readSpending(body.spending);
  return {
    at,
    positions: body.positions.map(readPosition).filter((p): p is OrgLivePosition => p !== null),
    mail: Array.isArray(body.mail) ? body.mail.map(readMail).filter((m): m is NonNullable<ReturnType<typeof readMail>> => m !== null) : [],
    bots: Array.isArray(body.bots) ? body.bots.map(readLiveBot).filter((b): b is OrgLiveBot => b !== null) : [],
    ...(spending === null ? {} : { spending }),
  };
}

function readLiveBot(row: unknown): OrgLiveBot | null {
  if (!isObject(row) || typeof row.handle !== "string" || row.handle === "") return null;
  const name = typeof row.name === "string" && row.name.trim() !== "" ? row.name.trim() : undefined;
  return { handle: row.handle, ...(name === undefined ? {} : { name }), status: STATUSES.find((s) => s === row.status) ?? "never", owed: count(row.owed) };
}

function readBot(row: unknown): ReplayBot | null {
  if (!isObject(row) || typeof row.handle !== "string" || row.handle === "") return null;
  const status = STATUSES.find((s) => s === row.status) ?? "never";
  const idle = time(row.idleAfterMs);
  return {
    handle: row.handle,
    position: idOrNull(row.position),
    status,
    lastCheckAt: time(row.lastCheckAt),
    lastActivityAt: time(row.lastActivityAt),
    offlineAfterMs: time(row.offlineAfterMs),
    idleAfterMs: idle === null ? 30 * 60 * 1000 : idle,
  };
}

function readEvent(row: unknown): ReplayEvent | null {
  if (!isObject(row)) return null;
  const at = time(row.at);
  if (at === null) return null;
  if (row.kind === "mail") {
    const mail = readMail(row);
    return mail === null ? null : { kind: "mail", ...mail };
  }
  if (row.kind === "opened" || row.kind === "started" || row.kind === "cleared") {
    return typeof row.key === "string" && row.key !== "" ? { kind: row.kind, at, key: row.key, position: idOrNull(row.position) } : null;
  }
  if (row.kind === "checkin" || row.kind === "activity") {
    return typeof row.bot === "string" && row.bot !== "" ? { kind: row.kind, at, bot: row.bot } : null;
  }
  return null;
}

/** A past window, from a served replay answer; events kept oldest first. */
export function readOrgReplay(body: unknown): OrgReplay | null {
  if (!isObject(body) || body.served !== true || !isObject(body.replay)) return null;
  const replay = body.replay;
  const from = time(replay.from);
  const to = time(replay.to);
  if (from === null || to === null || !Array.isArray(replay.positions)) return null;
  const events = Array.isArray(replay.events) ? replay.events.map(readEvent).filter((e): e is ReplayEvent => e !== null) : [];
  events.sort((a, b) => a.at - b.at);
  return {
    from,
    to,
    positions: replay.positions.map(readPosition).filter((p): p is OrgLivePosition => p !== null),
    bots: Array.isArray(replay.bots) ? replay.bots.map(readBot).filter((b): b is ReplayBot => b !== null) : [],
    events,
    truncated: replay.truncated === true,
  };
}

type Token = (refresh: false | { rejected: string }) => Promise<string>;

/** The office now, or null when it can't be had. */
export async function askOrgLive(options: { url: string; workspaceId: string; token: Token; fetchImpl?: typeof fetch }): Promise<OrgLiveSnapshot | null> {
  const answer = await postDataSync({ url: options.url, token: options.token, payload: { workspaceId: options.workspaceId }, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
  return answer === null || answer.status !== 200 ? null : readOrgLive(answer.body);
}

/** A past window, or null when it can't be had. */
export async function askOrgReplay(options: {
  url: string;
  workspaceId: string;
  from: number;
  to: number;
  token: Token;
  fetchImpl?: typeof fetch;
}): Promise<OrgReplay | null> {
  const answer = await postDataSync({
    url: options.url,
    token: options.token,
    payload: { workspaceId: options.workspaceId, from: Math.floor(options.from), to: Math.floor(options.to) },
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  return answer === null || answer.status !== 200 ? null : readOrgReplay(answer.body);
}
