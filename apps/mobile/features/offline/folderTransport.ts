/** Long enough for a slow link, short enough that the control plane still answers in good time behind it. */
export const GATEWAY_FOLDER_NOTES_TIMEOUT_MS = 8_000;

/** `POST /files/folder-notes` on the gateway that serves `mcpEndpoint`, or `null`. The grant names the workspace. */
export function folderNotesUrl(mcpEndpoint: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(mcpEndpoint);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return `${parsed.origin}/files/folder-notes`;
}

/** A grant refused because this person is no member of the workspace, or it is gone. */
export const isNotMember = (error: unknown): boolean => (error as { data?: { code?: unknown } } | null)?.data?.code === "WORKSPACE_NOT_FOUND";

/** A POST to the gateway with the console grant: refused once, re-minted once, never a loop. `null` for no answer. */
export async function postWithGrant(options: {
  retainDenial?: boolean;
  /** Rethrow a grant refused because this person is no member of the workspace, for `throughReach` (`pinnedReach.ts`). */
  throwNotMember?: boolean;
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  body: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** How the answer's body is read. Absent: as JSON. */
  read?: (response: Response) => Promise<unknown>;
}): Promise<{ status: number; body: unknown } | null> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function") return null;
  const send = async (token: string): Promise<{ status: number; body: unknown } | null> => {
    if (options.signal?.aborted === true) return null;
    const abort = typeof AbortController === "function" ? new AbortController() : null;
    const onExternalAbort = () => abort?.abort();
    if (abort !== null && options.signal !== undefined) {
      if (options.signal.aborted) abort.abort();
      else options.signal.addEventListener("abort", onExternalAbort, { once: true });
    }
    const deadline = setTimeout(() => abort?.abort(), options.timeoutMs ?? GATEWAY_FOLDER_NOTES_TIMEOUT_MS);
    try {
      const response = await doFetch(options.url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: options.body,
        ...(abort === null ? {} : { signal: abort.signal }),
      });
      const body = await (options.read ?? ((said: Response) => said.json()))(response).catch(() => null);
      return abort?.signal.aborted ? null : { status: response.status, body };
    } catch {
      return null;
    } finally {
      clearTimeout(deadline);
      if (abort !== null && options.signal !== undefined) options.signal.removeEventListener("abort", onExternalAbort);
    }
  };

  let token: string;
  try {
    token = await options.token(false);
  } catch (error) {
    if (options.throwNotMember === true && isNotMember(error)) throw error;
    return null;
  }
  let answer = await send(token);
  if (answer?.status === 401) {
    try {
      token = await options.token({ rejected: token });
    } catch {
      return options.retainDenial ? answer : null;
    }
    answer = await send(token) ?? (options.retainDenial ? answer : null);
  }
  return answer;
}
