/**
 * The old search databases (Cloudflare D1): the credential's names, and deleting one.
 *
 * Nothing here creates, fills or searches a database any more: a workspace's own object answers its searches
 * (`apps/mcp/src/workspaceStore/searchIndex.js`). What is left lets go of a workspace's old copy when its storage is
 * released, and lets the gateway read the older replay lines one still holds.
 */

export const CLOUDFLARE_API_BASE = "https://api.cloudflare.com/client/v4";

/**
 * The `appSecrets` names both halves of the credential are stored under: one spelling, because several callers open
 * them.
 */
export const D1_TOKEN_SECRET = "SEARCH_D1_API_TOKEN";
export const D1_ACCOUNT_SECRET = "SEARCH_D1_ACCOUNT_ID";

export type D1ErrorCode =
  | "NOT_CONFIGURED"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "REFUSED";

export class D1Error extends Error {
  readonly code: D1ErrorCode;
  /**
   * What Cloudflare actually said, for the structured log and nothing else.
   *
   * **Never a row, never a screen.** `message` above and `D1_MESSAGES` below
   * are what a person reads, and the rule that keeps a provider sentence out
   * of them — it can name an account, a database or the token — is a rule
   * about what is *shown*, not about what is *known*. Dropping the provider's
   * own code and text at `classify` turned every 4xx that is not one of the
   * four statuses below into the same six words on a settings card with
   * nothing behind them anywhere: the deployment that hit one had no way to
   * learn whether it was a name already taken, an account out of databases, or
   * a statement D1 would not accept. So the detail is carried, and the
   * provisioner logs it beside the workspace id.
   *
   * Empty when the body was not JSON, which is itself worth seeing.
   */
  readonly detail: string;
  constructor(code: D1ErrorCode, message: string, detail = "") {
    super(message);
    this.name = "D1Error";
    this.code = code;
    this.detail = detail;
  }
}

export interface D1Envelope<T> {
  success: boolean;
  result?: T;
  errors?: { code?: number; message?: string }[];
}

/**
 * Cloudflare's own account of a failure, flattened onto one line.
 *
 * Codes as well as messages: `lib/cloudflare.ts` classifies on the numeric
 * code precisely because it is the specific signal, and a log that records
 * only the status says nothing a retry would not have said.
 */
function providerDetail(
  status: number,
  body: D1Envelope<unknown> | null,
): string {
  const said = (body?.errors ?? [])
    .map((entry) =>
      [entry.code, entry.message].filter((part) => part !== undefined).join(" "),
    )
    .filter((part) => part.length > 0);
  return said.length === 0 ? `HTTP ${status}` : `HTTP ${status}: ${said.join("; ")}`;
}

function classify(status: number, body: D1Envelope<unknown> | null): D1Error {
  // Our codes, from a closed set, never the provider's text — the same rule
  // `lib/cloudflare.ts` states. A provider message can name an account, a
  // database, or the token itself. It travels as `detail`, which the caller
  // logs and never records on a row.
  const detail = providerDetail(status, body);
  if (status === 401 || status === 403) {
    return new D1Error(
      "UNAUTHORIZED",
      "The search database credential was refused.",
      detail,
    );
  }
  if (status === 404) {
    return new D1Error("NOT_FOUND", "That search database does not exist.", detail);
  }
  if (status === 429) {
    return new D1Error(
      "RATE_LIMITED",
      "Cloudflare is rate limiting this account.",
      detail,
    );
  }
  if (status >= 500) {
    return new D1Error("UNAVAILABLE", "Cloudflare did not answer. Retry.", detail);
  }
  return new D1Error(
    "REFUSED",
    `Cloudflare refused the request (${status}).`,
    detail,
  );
}

export interface D1Config {
  accountId: string;
  apiToken: string;
  fetchImpl?: typeof globalThis.fetch;
}

async function call<T>(
  config: D1Config,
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
    // The caught error can quote the request, headers included. Dropped rather
    // than wrapped — the same reasoning `controlPlane.js` gives.
    throw new D1Error("UNAVAILABLE", "Cloudflare could not be reached.");
  }

  let body: D1Envelope<T> | null = null;
  try {
    body = (await response.json()) as D1Envelope<T>;
  } catch {
    body = null;
  }

  if (!response.ok || body?.success !== true) {
    throw classify(response.status, body);
  }
  return body.result as T;
}

export async function deleteDatabase(
  config: D1Config,
  databaseId: string,
): Promise<void> {
  try {
    await call<unknown>(
      config,
      `/accounts/${config.accountId}/d1/database/${databaseId}`,
      { method: "DELETE" },
    );
  } catch (error) {
    // A database that is already gone is a successful delete. Anything else
    // rethrows, because "we could not delete the copy of their notes" must not
    // be swallowed into a green release.
    if (error instanceof D1Error && error.code === "NOT_FOUND") return;
    throw error;
  }
}
