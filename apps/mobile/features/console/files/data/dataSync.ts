/**
 * The app's side of the data sync object (`apps/mcp/src/data/sync/route.js`): arming a Fetch from a URL source or
 * a right-now metric (kept hourly beside its note), and asking how each one's last run went, through the gateway's
 * `POST /@slug/files/data-sync` with the console's own grant (as `gatewayNoteWrite.ts` saves a note).
 *
 * The gateway decides everything: who may arm (an owner or editor), which sources the reader may ask about (only the
 * ones whose about.md they can read), and whether the address is one it will fetch. This file only sends and reads.
 * Pure apart from `fetch`; fields are read by name, never spread.
 */

import type { SyncState } from "./words";

export const DATA_SYNC_PATH = "/files/data-sync";
const TIMEOUT_MS = 30_000;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

/** One run, as the sync object keeps it: when, how it went, and the plain sentence when it did not. */
export interface SyncRun {
  readonly at: number;
  readonly outcome: "ok" | "partial" | "failed" | "stopped";
  readonly said?: string;
  readonly rows?: number;
}

export interface SourceSync {
  /** The source's about.md path. */
  readonly about: string;
  /** Whether it runs every hour now. */
  readonly armed: boolean;
  readonly last: SyncRun | null;
  /** The last GOOD sync, kept when a later run fails or stops: when, and how many rows it wrote. */
  readonly synced?: { readonly at: number; readonly rows?: number } | null;
  /** The plain sentence for the sync's status, e.g. "Last synced: 2026-11-28 13:00 UTC · 2 rows", or absent. */
  readonly line?: string;
}

/** `POST /@slug/files/data-sync` on the gateway that serves `mcpEndpoint`, or `null`. */
export function dataSyncUrl(mcpEndpoint: string, slug: string | null | undefined): string | null {
  if (typeof slug !== "string" || !SLUG.test(slug)) return null;
  let parsed: URL;
  try {
    parsed = new URL(mcpEndpoint);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return `${parsed.origin}/@${slug}${DATA_SYNC_PATH}`;
}

function runOf(value: unknown): SyncRun | null {
  if (!value || typeof value !== "object") return null;
  const { at, outcome, said, rows } = value as Record<string, unknown>;
  if (typeof at !== "number" || !Number.isFinite(at) || (outcome !== "ok" && outcome !== "partial" && outcome !== "failed" && outcome !== "stopped")) return null;
  return { at, outcome, ...(typeof said === "string" ? { said: said.slice(0, 500) } : {}), ...(typeof rows === "number" && Number.isFinite(rows) ? { rows } : {}) };
}

/** The last good sync, or null when the object kept none or it is malformed. */
function syncedOf(value: unknown): { at: number; rows?: number } | null {
  if (!value || typeof value !== "object") return null;
  const { at, rows } = value as Record<string, unknown>;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  if (rows !== undefined && (typeof rows !== "number" || !Number.isFinite(rows))) return null;
  return { at, ...(typeof rows === "number" ? { rows } : {}) };
}

/** One source's answer, or null for one this build cannot read. A right-now metric's names its note as `metric`. */
export function readSourceSync(value: unknown): SourceSync | null {
  if (!value || typeof value !== "object") return null;
  const { armed, last, synced, line } = value as Record<string, unknown>;
  const fields = value as Record<string, unknown>;
  const about = typeof fields.about === "string" ? fields.about : fields.metric;
  if (typeof about !== "string" || about === "") return null;
  const good = syncedOf(synced);
  return {
    about,
    armed: armed === true,
    last: runOf(last),
    ...(good === null ? {} : { synced: good }),
    ...(typeof line === "string" ? { line: line.slice(0, 500) } : {}),
  };
}

/** What a source's status line reads (`words.ts` `sourceStatus`) from its sync's last run. */
export function syncStateOf(sync: SourceSync | undefined): SyncState {
  const last = sync?.last ?? null;
  if (last === null) return { known: sync !== undefined, ...(sync !== undefined && sync.armed === false ? { stopped: true } : {}) };
  // A failed or stopped run keeps the last good sync's time and rows, so the status still says when it last synced.
  // A partial run wrote the sheets it has, so it is a sync, with its sentence naming the ones it could not write.
  const wrote = last.outcome === "ok" || last.outcome === "partial";
  const good = wrote ? null : (sync?.synced ?? null);
  const rows = last.rows ?? good?.rows;
  return {
    known: true,
    ...(wrote ? { syncedAt: last.at } : { failedAt: last.at }),
    ...(last.outcome === "partial" ? { partial: true } : {}),
    ...(good === null ? {} : { syncedAt: good.at }),
    ...(last.outcome === "stopped" || sync?.armed === false ? { stopped: true } : {}),
    ...(last.said === undefined ? {} : { said: last.said }),
    ...(rows === undefined ? {} : { rows }),
  };
}

export type DataSyncAnswer = { ok: true; sources: SourceSync[] } | { ok: false; said: string };

/** What one call asks: a url source by its about.md (`about`), or a right-now metric by its note (`metric`). */
export type DataSyncBody =
  | { op: "arm"; about: string }
  | { op: "status"; about: readonly string[] }
  | { op: "arm"; metric: string }
  | { op: "status"; metric: readonly string[] }
  /** An owner connecting an app source by its about.md, with the key it reads with: sent once, never kept here. */
  | { op: "connect"; about: string; key: string; account?: string; client?: string }
  | { op: "disconnect"; app: string };

type Token = (refresh: false | { rejected: string }) => Promise<string>;

/** One POST with the console grant: refused once, re-minted once. `null` when it could not be sent or read. */
export async function postDataSync(options: { url: string; token: Token; payload: Record<string, unknown>; fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<{ status: number; body: Record<string, unknown> | null } | null> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function") return null;
  const payload = JSON.stringify(options.payload);
  const send = async (token: string) => {
    const abort = typeof AbortController === "function" ? new AbortController() : null;
    const deadline = setTimeout(() => abort?.abort(), options.timeoutMs ?? TIMEOUT_MS);
    try {
      const response = await doFetch(options.url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: payload,
        ...(abort === null ? {} : { signal: abort.signal }),
      });
      return { status: response.status, body: (await response.json().catch(() => null)) as Record<string, unknown> | null };
    } finally {
      clearTimeout(deadline);
    }
  };
  try {
    let token = await options.token(false);
    let answer = await send(token);
    if (answer.status === 401) {
      token = await options.token({ rejected: token });
      answer = await send(token);
    }
    return answer;
  } catch {
    return null;
  }
}

/**
 * One call with the console grant: refused once, re-minted once. The workspace is named beside the body.
 */
export async function callDataSync(options: {
  url: string;
  token: Token;
  workspaceId: string;
  body: DataSyncBody;
  fetchImpl?: typeof fetch;
}): Promise<DataSyncAnswer> {
  const unreachable: DataSyncAnswer = { ok: false, said: "Context couldn't reach the sync just now. Try again." };
  const body0 = options.body;
  const payload =
    body0.op === "connect"
      ? { workspaceId: options.workspaceId, op: body0.op, about: body0.about, key: body0.key, ...(body0.account === undefined ? {} : { account: body0.account }), ...(body0.client === undefined ? {} : { client: body0.client }) }
      : body0.op === "disconnect"
        ? { workspaceId: options.workspaceId, op: body0.op, app: body0.app }
        : "metric" in body0
          ? { workspaceId: options.workspaceId, op: body0.op, metric: body0.metric }
          : { workspaceId: options.workspaceId, op: body0.op, about: body0.about };
  const answer = await postDataSync({ url: options.url, token: options.token, payload, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
  if (answer === null) return unreachable;
  const body = answer.body ?? {};
  if (answer.status === 200) {
    if (options.body.op === "disconnect") return { ok: true, sources: [] };
    if (options.body.op === "arm" || options.body.op === "connect") {
      const one = readSourceSync(body);
      return one === null ? unreachable : { ok: true, sources: [one] };
    }
    const list = Array.isArray(body.sources) ? body.sources.map(readSourceSync).filter((one): one is SourceSync => one !== null) : [];
    return { ok: true, sources: list };
  }
  if (typeof body.message === "string" && body.message !== "") return { ok: false, said: body.message.slice(0, 500) };
  if (answer.status === 403) return { ok: false, said: options.body.op === "connect" || options.body.op === "disconnect" ? "Only this workspace's owners can connect an app." : "Only this workspace's owners and editors can sync a source." };
  if (answer.status === 501) return { ok: false, said: "This deployment doesn't sync sources." };
  return unreachable;
}
