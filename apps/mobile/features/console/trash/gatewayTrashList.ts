/**
 * The Trash page's list read from the workspace object through the gateway's `POST /files/trash-list`, with the
 * console grant as a bearer and an empty JSON body, for everyone since 2026-12-09 (the flag
 * `files.app-trash-list-in-objects` launched and is gone); `useTrashListing` asks.
 *
 * The answer is one of three things:
 *  - `listed`: the object's list, with its fields read by name;
 *  - `unreached`: nobody answered for this workspace's trash. That is `409 not_object`, no gateway address, no fetch,
 *    a grant that cannot be minted, a network failure or timeout, and a 401 that a re-mint did not cure. A list already
 *    on screen stays; with none, the page says it can't be listed right now;
 *  - `refused`: the gateway answered and said no (403, 404, 400, 405, 5xx, a 409 with another error, or a 200 whose
 *    body does not parse). The page shows no list at all.
 *
 * Pure apart from `fetch`; fields are read by name, never spread.
 */

import { objectFileOpUrl } from "../files/objectFileOps";
import type { TrashItem } from "./trashCopy";

/** Long enough for a long trash on a slow link; the page shows its unavailable line past it. */
export const TRASH_LIST_TIMEOUT_MS = 10_000;

export interface TrashListing {
  items: TrashItem[];
  more: boolean;
  keepDays: number;
}

export type TrashListAnswer = { kind: "listed"; listing: TrashListing } | { kind: "unreached" } | { kind: "refused" };

export interface TrashListTarget {
  /** The gateway's origin; `null` when the endpoint is not a URL, which reaches nobody. */
  origin: string | null;
  /** The workspace's name, without its `@`, when known: the request is addressed to the workspace. */
  slug?: string | null;
  /** A console grant's bearer for the workspace. `rejected` names a token the gateway just refused. */
  mint: (rejected?: string) => Promise<string>;
  timeoutMs?: number;
}

const UNREACHED: TrashListAnswer = { kind: "unreached" };
const REFUSED: TrashListAnswer = { kind: "refused" };

interface Reply {
  status: number;
  body: unknown;
}

export async function trashListThroughGateway(
  target: TrashListTarget,
  fetchImpl: typeof fetch | undefined = globalThis.fetch,
  timeoutMs?: number,
): Promise<TrashListAnswer> {
  if (target.origin === null || typeof fetchImpl !== "function") return UNREACHED;
  const budget = timeoutMs ?? target.timeoutMs ?? TRASH_LIST_TIMEOUT_MS;
  let token: string;
  try {
    token = await target.mint();
  } catch {
    return UNREACHED;
  }
  let reply = await send(target, fetchImpl, budget, token);
  if (reply === null) return UNREACHED;
  if (reply.status === 401) {
    try {
      token = await target.mint(token);
    } catch {
      return UNREACHED;
    }
    reply = await send(target, fetchImpl, budget, token);
    if (reply === null || reply.status === 401) return UNREACHED;
  }
  if (reply.status === 200) {
    const listing = readTrashList(reply.body);
    return listing === null ? REFUSED : { kind: "listed", listing };
  }
  if (reply.status === 409 && errorOf(reply.body) === "not_object") return UNREACHED;
  return REFUSED;
}

/** One request with its deadline; `null` for a network failure or a timeout. */
async function send(target: TrashListTarget, fetchImpl: typeof fetch, timeoutMs: number, token: string): Promise<Reply | null> {
  const abort = typeof AbortController === "function" ? new AbortController() : null;
  const deadline = setTimeout(() => abort?.abort(), timeoutMs);
  try {
    const response = await fetchImpl(objectFileOpUrl({ origin: target.origin, slug: target.slug ?? null }, "/files/trash-list"), {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: "{}",
      ...(abort === null ? {} : { signal: abort.signal }),
    });
    const body = await response.json().catch(() => null);
    if (abort?.signal.aborted) return null;
    return { status: response.status, body };
  } catch {
    return null;
  } finally {
    clearTimeout(deadline);
  }
}

/** The gateway's list, or `null` for a body this build cannot read in full. */
export function readTrashList(body: unknown): TrashListing | null {
  if (body === null || typeof body !== "object") return null;
  const { kind, items, more, keepDays } = body as Record<string, unknown>;
  if (kind !== "trashList" || !Array.isArray(items) || typeof more !== "boolean" || typeof keepDays !== "number") return null;
  const rows: TrashItem[] = [];
  for (const raw of items) {
    const row = readItem(raw);
    if (row === null) return null;
    rows.push(row);
  }
  return { items: rows, more, keepDays };
}

function readItem(raw: unknown): TrashItem | null {
  if (raw === null || typeof raw !== "object") return null;
  const { trash, path, kind, at, eraseAt, byYou, byName, notes } = raw as Record<string, unknown>;
  if (typeof trash !== "string" || typeof path !== "string") return null;
  if (kind !== "file" && kind !== "folder") return null;
  if (typeof at !== "number" || typeof eraseAt !== "number" || typeof byYou !== "boolean") return null;
  if (byName !== null && typeof byName !== "string") return null;
  if (typeof notes !== "number") return null;
  return { trash, path, kind, at, eraseAt, byYou, byName: byName as string | null, notes };
}

function errorOf(body: unknown): string | undefined {
  if (body === null || typeof body !== "object") return undefined;
  const error = (body as { error?: unknown }).error;
  return typeof error === "string" ? error : undefined;
}
