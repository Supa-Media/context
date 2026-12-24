export interface ConsoleGrant {
  accessToken: string;
  expiresAt: number;
  scopes: string[];
}

/**
 * How a caller asks for a grant.
 *
 * `false` takes the held one while it is fresh. `true` mints regardless.
 * `{ rejected }` is what a consumer passes after the gateway refused a token:
 * it mints only if that token is still the one held, so the editor, presence
 * and the agent reacting to the same rotation cause one mint rather than three
 * — and a consumer that was told about a token another consumer already
 * replaced simply receives the replacement. Minting for an instance revokes
 * that instance's previous token on the server, which is why this matters.
 */
export type GrantRefresh = boolean | { rejected: string };

/**
 * How long a mint may take before every caller waiting on it is told it failed.
 *
 * Without it one mint that never settles is returned to every consumer, for
 * every note, for as long as the tab is open: the pending promise is shared,
 * so a timeout in any one caller could not release it.
 */
export const GRANT_MINT_TIMEOUT_MS = 15_000;

/** A mint that did not answer in time. Retryable: nothing was refused. */
export class GrantTimeoutError extends Error {
  constructor() {
    super("Console grant timed out");
    this.name = "GrantTimeoutError";
  }
}

/**
 * This person has had every grant the hour allows (`CONSOLE_MINT_LIMIT`). The limit is the person's and not a
 * workspace's, so nothing asks again before it ends; `data` is as the control plane sent it, with the wait left now.
 */
export class GrantLimitedError extends Error {
  readonly data: { code: "RATE_LIMITED"; retryAfterMs: number };
  constructor(retryAfterMs: number) {
    super("Too many console grants");
    this.name = "GrantLimitedError";
    this.data = { code: "RATE_LIMITED", retryAfterMs };
  }
}

/** The longest a refusal is believed: the limit's own hour. */
const LONGEST_LIMIT_MS = 60 * 60_000;

/** How long the control plane or the cache says to wait before the next grant, or null for any other failure. */
export function grantRetryAfterMs(error: unknown): number | null {
  const data = error !== null && typeof error === "object" ? (error as { data?: unknown }).data : null;
  if (data === null || typeof data !== "object") return null;
  const { code, retryAfterMs } = data as { code?: unknown; retryAfterMs?: unknown };
  if (code !== "RATE_LIMITED" || typeof retryAfterMs !== "number" || !Number.isFinite(retryAfterMs)) return null;
  return Math.min(LONGEST_LIMIT_MS, Math.max(0, retryAfterMs));
}

/**
 * The control plane's own "no": the workspace is not this person's any more,
 * or their role grants nothing. Unlike a socket close or a gateway 401 — which
 * a rotated or expired token also produces — this is an answer about
 * membership, and retrying or refreshing cannot change it. `NOT_AUTHENTICATED`
 * is deliberately absent: a Convex session between token refreshes says it
 * too, and signing out unmounts every consumer anyway.
 */
const DEFINITIVE_REFUSALS = new Set(["WORKSPACE_NOT_FOUND", "NO_SCOPES_GRANTED"]);

export function isDefinitiveGrantRefusal(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const data = (error as { data?: unknown }).data;
  if (!data || typeof data !== "object") return false;
  const code = (data as { code?: unknown }).code;
  return typeof code === "string" && DEFINITIVE_REFUSALS.has(code);
}

/** Every cache holding grants on this page: one for each signed-in client. */
const caches = new Set<ConsoleGrantCache>();

/** Drop every grant every cache holds or is waiting for (`forgetConsoleGrants.ts`). */
export function forgetHeldGrants(): void {
  for (const cache of [...caches]) cache.forget();
}

/** Any grant held now with a minute left on it, or null: for a send that must never mint one. */
export function heldGrant(): ConsoleGrant | null {
  for (const cache of caches) {
    const grant = cache.fresh();
    if (grant !== null) return grant;
  }
  return null;
}

/** One in-memory grant per workspace, shared by editor, presence and agent. */
export class ConsoleGrantCache {
  private grants = new Map<string, ConsoleGrant>();
  private pending = new Map<string, { ticket: number; promise: Promise<ConsoleGrant> }>();
  private tickets = 0;
  /** When the hourly limit ends, once it has been reached; nothing is minted before. */
  private limitedUntil = 0;
  /** How many times this was emptied: a mint asked for before then is not kept when it answers. */
  private emptied = 0;

  constructor(readonly instanceId: string, private readonly timeoutMs = GRANT_MINT_TIMEOUT_MS) {}

  /** Signed out: hold nothing, and keep nothing still on its way. */
  forget(): void {
    this.emptied += 1;
    this.grants.clear();
    this.pending.clear();
    caches.delete(this);
  }

  /**
   * Hold a grant minted elsewhere for this instance (the note reader's, before the app booted), unless one is held or
   * on its way already. In memory only, like every grant here; expiry and refresh then work as for a minted one.
   */
  seed(workspaceId: string, grant: ConsoleGrant): void {
    if (this.pending.has(workspaceId) || this.grants.has(workspaceId)) return;
    this.grants.set(workspaceId, grant);
    caches.add(this);
  }

  /** One of the grants held here that is still fresh, whichever workspace it is for, or null. */
  fresh(): ConsoleGrant | null {
    for (const grant of this.grants.values()) if (grant.expiresAt - Date.now() > 60_000) return grant;
    return null;
  }

  get(workspaceId: string, mint: () => Promise<ConsoleGrant>, refresh: GrantRefresh = false): Promise<ConsoleGrant> {
    const pending = this.pending.get(workspaceId);
    if (pending) return pending.promise;
    const held = this.grants.get(workspaceId);
    const force = refresh === true ||
      (typeof refresh === "object" && held !== undefined && held.accessToken === refresh.rejected);
    if (!force && held && held.expiresAt - Date.now() > 60_000) return Promise.resolve(held);

    const wait = this.limitedUntil - Date.now();
    if (wait > 0) return Promise.reject(new GrantLimitedError(wait));

    const ticket = ++this.tickets;
    const emptied = this.emptied;
    caches.add(this);
    const release = () => {
      if (this.pending.get(workspaceId)?.ticket === ticket) this.pending.delete(workspaceId);
    };
    const promise = new Promise<ConsoleGrant>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        settled = true;
        release();
        reject(new GrantTimeoutError());
      }, this.timeoutMs);
      mint().then((grant) => {
        clearTimeout(timer);
        // A mint answering after its deadline is discarded, never cached: a
        // newer mint may already be held, and the callers have moved on.
        if (settled) return;
        settled = true;
        if (this.emptied !== emptied) return reject(new Error("Not authenticated"));
        this.grants.set(workspaceId, grant);
        release();
        resolve(grant);
      }, (error: unknown) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        release();
        const limit = grantRetryAfterMs(error);
        if (limit !== null) this.limitedUntil = Math.max(this.limitedUntil, Date.now() + limit);
        reject(error);
      });
    });
    this.pending.set(workspaceId, { ticket, promise });
    return promise;
  }
}
