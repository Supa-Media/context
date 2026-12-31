/**
 * Creating and deleting one workspace's meaning index (a Cloudflare Vectorize
 * index), over Cloudflare's REST API.
 *
 * The control plane's half of search by meaning, shaped exactly like
 * `lib/d1.ts` is for fast search: it makes the index and deletes it, and never
 * reads a note. What goes *into* the index is decided in the gateway
 * (`apps/mcp/src/search/meaning/`), beside the search it serves.
 *
 * ## The credential
 *
 * The same token and account as fast search (`SEARCH_D1_API_TOKEN`,
 * `SEARCH_D1_ACCOUNT_ID`), which needs Vectorize:Edit and Workers AI:Read on
 * top of D1:Edit. One token for the account that holds customers' derived
 * search data, rather than a second one to configure, rotate and forget.
 *
 * ## Errors
 *
 * Our codes, from the same closed set as `lib/d1.ts`, never the provider's
 * text on a row: a provider message can name the account, the index or the
 * token. Cloudflare's own account of a failure travels as `detail` for the
 * structured log, beside the workspace id and nothing else.
 */

import { CLOUDFLARE_API_BASE } from "./d1";

export type MeaningErrorCode =
  | "NOT_CONFIGURED"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "REFUSED";

export class MeaningIndexError extends Error {
  readonly code: MeaningErrorCode;
  /** Cloudflare's own words, for the log only. Never a row, never a screen. */
  readonly detail: string;
  constructor(code: MeaningErrorCode, message: string, detail = "") {
    super(message);
    this.name = "MeaningIndexError";
    this.code = code;
    this.detail = detail;
  }
}

export interface MeaningConfig {
  accountId: string;
  apiToken: string;
  fetchImpl?: typeof globalThis.fetch;
}

interface Envelope<T> {
  success: boolean;
  result?: T;
  errors?: { code?: number; message?: string }[];
}

function providerDetail(status: number, body: Envelope<unknown> | null): string {
  const said = (body?.errors ?? [])
    .map((entry) => [entry.code, entry.message].filter((part) => part !== undefined).join(" "))
    .filter((part) => part.length > 0);
  return said.length === 0 ? `HTTP ${status}` : `HTTP ${status}: ${said.join("; ")}`;
}

function classify(status: number, body: Envelope<unknown> | null): MeaningIndexError {
  const detail = providerDetail(status, body);
  if (status === 401 || status === 403) {
    return new MeaningIndexError("UNAUTHORIZED", "The search credential was refused.", detail);
  }
  if (status === 404) {
    return new MeaningIndexError("NOT_FOUND", "That meaning index does not exist.", detail);
  }
  if (status === 429) {
    return new MeaningIndexError("RATE_LIMITED", "Cloudflare is rate limiting this account.", detail);
  }
  if (status >= 500) {
    return new MeaningIndexError("UNAVAILABLE", "Cloudflare did not answer. Retry.", detail);
  }
  return new MeaningIndexError("REFUSED", `Cloudflare refused the request (${status}).`, detail);
}

async function call<T>(
  config: MeaningConfig,
  path: string,
  init: { method: string; body?: unknown },
): Promise<T> {
  const fetchImpl = config.fetchImpl ?? globalThis.fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${CLOUDFLARE_API_BASE}${path}`, {
      method: init.method,
      headers: {
        // The token appears here and nowhere else.
        Authorization: `Bearer ${config.apiToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      redirect: "manual",
    });
  } catch {
    // The caught error can quote the request, headers included. Dropped.
    throw new MeaningIndexError("UNAVAILABLE", "Cloudflare could not be reached.");
  }
  let body: Envelope<T> | null = null;
  try {
    body = (await response.json()) as Envelope<T>;
  } catch {
    body = null;
  }
  if (!response.ok || body?.success !== true) throw classify(response.status, body);
  return body.result as T;
}

/** Delete the index. Already gone is a successful delete; anything else rethrows. */
export async function deleteMeaningIndex(config: MeaningConfig, name: string): Promise<void> {
  try {
    await call<unknown>(
      config,
      `/accounts/${config.accountId}/vectorize/v2/indexes/${encodeURIComponent(name)}`,
      { method: "DELETE" },
    );
  } catch (error) {
    if (error instanceof MeaningIndexError && error.code === "NOT_FOUND") return;
    throw error;
  }
}

