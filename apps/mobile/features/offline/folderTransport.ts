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

/** A POST to the gateway with the console grant: refused once, re-minted once, never a loop. `null` for no answer. */
export async function postWithGrant(options: {
  retainDenial?: boolean;
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  body: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** How the answer's body is read. Absent: as JSON. */
  read?: (response: Response) => Promise<unknown>;
}): Promise<{ status: number; body: unknown } | null> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function") return null;
  const send = async (token: string): Promise<{ status: number; body: unknown } | null> => {
    const abort = typeof AbortController === "function" ? new AbortController() : null;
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
    }
  };

  let token: string;
  try {
    token = await options.token(false);
  } catch {
    return null;
  }
  let answer = await send(token);
  if (answer?.status === 401) {
    try {
      token = await options.token({ rejected: token });
    } catch {
      return options.retainDenial ? answer : null;
    }
    const resent = await send(token);
    if (resent === null) return null;
    answer = resent;
  }
  return answer;
}
