/**
 * One note read as the app reads it, for the preview seed and the live staging checks: a console grant minted with the
 * persona's own sign-in, then the gateway's `POST /files/read`. The control plane reads no note (SUPA-93, 2026-12-31).
 *
 * A refusal throws an error with `data.code`, as a Convex refusal does: `FILE_NOT_FOUND` for a note that is missing or
 * held back, and the minting's own code for a workspace the persona is not in. No origin or token is ever in a message.
 */
import { makeFunctionReference } from "convex/server";

const CODES = { 400: "PATH_INVALID", 403: "FORBIDDEN", 404: "FILE_NOT_FOUND" };
const MINT = makeFunctionReference("functions/agentGrant:mintConsoleGrant");
/** Tries for an answer that says nothing about the note (a gateway just deployed, a store just made). */
const TRIES = 4;

/** `read(client, {workspaceId, path})` over the gateway at `origin`, one grant kept per client and workspace. */
export function gatewayNoteReader(origin, { fetchImpl = (...args) => fetch(...args), pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  if (typeof origin !== "string" || !origin.startsWith("https://")) throw new Error("The gateway's origin must be an https address.");
  const grants = new WeakMap();
  const tokenFor = async (client, workspaceId, fresh) => {
    if (!grants.has(client)) grants.set(client, new Map());
    const held = grants.get(client).get(workspaceId);
    if (!fresh && held && held.expiresAt - Date.now() > 60_000) return held.accessToken;
    const grant = await client.action(MINT, { workspaceId });
    grants.get(client).set(workspaceId, grant);
    return grant.accessToken;
  };
  return async (client, { workspaceId, path }) => {
    let status = 0;
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      if (attempt > 0) await pause(1_000 * attempt);
      const token = await tokenFor(client, workspaceId, status === 401);
      const response = await fetchImpl(`${new URL(origin).origin}/files/read`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ path }),
        signal: AbortSignal.timeout(30_000),
      }).catch(() => null);
      status = response?.status ?? 0;
      if (status === 200) return await response.json();
      if (CODES[status]) break;
    }
    const code = CODES[status] ?? "STORAGE_UNAVAILABLE";
    throw Object.assign(new Error(`The gateway did not read the note (${code}, HTTP ${status}).`), { data: { code } });
  };
}
