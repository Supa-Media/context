/**
 * One note read, saved, moved, archived or shared, or a workspace's files listed, as the app does it, for the preview seed and the live staging checks: a
 * console grant minted with the persona's own sign-in, then the gateway's `POST /files/read`, `/files/write`,
 * `/files/move`, `/files/visibility` or `/files/tree`. The control plane does none of it (SUPA-93, 2027-01-01).
 *
 * A refusal throws an error with `data.code`, as a Convex refusal does: `FILE_NOT_FOUND` for a note that is missing or
 * held back, and the minting's own code for a workspace the persona is not in. No origin or token is ever in a message.
 */
import { makeFunctionReference } from "convex/server";

const CODES = { 400: "PATH_INVALID", 403: "FORBIDDEN", 404: "FILE_NOT_FOUND" };
const MINT = makeFunctionReference("functions/agentGrant:mintConsoleGrant");
const MINE = makeFunctionReference("functions/workspaces:listMyWorkspaces");
const INSTANCE = `read-${crypto.randomUUID()}`;
/** Tries for an answer that says nothing about the note (a gateway just deployed, a store just made). */
const TRIES = 4;

/** One grant kept per client and workspace, whichever reader below asked for it. */
const grants = new WeakMap();

/** `read(client, {workspaceId, path})` over the gateway at `origin`. */
export function gatewayNoteReader(origin, options) {
  const ask = gatewayAsker(origin, options);
  return async (client, { workspaceId, path }) => await ask(client, workspaceId, "/files/read", { path });
}

/**
 * `write(client, {workspaceId, path, text, expectedEtag?})`, as the app saves: no `expectedEtag` is a create. A refusal
 * carries the gateway's own code (`CONFLICT`, `POSITION_READ_ONLY`), and `INSUFFICIENT_ROLE` for somebody who may not
 * write there. A try that was not answered may have landed, so a conflict after one is a save when the note holds the text.
 */
export function gatewayNoteWriter(origin, options) {
  const read = gatewayNoteReader(origin, options);
  const ask = gatewayAsker(origin, options);
  return async (client, { workspaceId, path, text, expectedEtag }) => {
    let unanswered = false;
    const told = (status) => { if (status === 0 || status >= 500) unanswered = true; };
    try {
      return await ask(client, workspaceId, "/files/write", { workspaceId, path, text, ...(expectedEtag === undefined ? {} : { expectedEtag }) }, { refusal: writeRefusal, told });
    } catch (error) {
      if (!unanswered || error?.data?.code !== "CONFLICT") throw error;
      const held = await read(client, { workspaceId, path }).catch(() => null);
      if (held?.text !== text) throw error;
      return { kind: "written", path, etag: held.etag };
    }
  };
}

/** A save's refusal by name, or null for an answer worth asking again (a store just made, a gateway just deployed). */
function writeRefusal(status, body) {
  if (status < 400 || status >= 500 || status === 401 || status === 429) return null;
  if (typeof body?.code === "string") return body.code;
  if (status === 403) return "INSUFFICIENT_ROLE";
  return status === 409 ? null : (CODES[status] ?? "INVALID");
}

/** `folder(client, {workspaceId, path})`: one folder's entries. `paths(client, {workspaceId})`: every note's path. */
export function gatewayLister(origin, options) {
  const ask = gatewayAsker(origin, options);
  return {
    folder: async (client, { workspaceId, path }) => (await ask(client, workspaceId, "/files/tree", { folder: path })).entries,
    paths: async (client, { workspaceId }) => {
      const paths = [];
      for (let cursor; cursor !== null; ) {
        const page = await ask(client, workspaceId, "/files/tree", { paths: "notes", ...(cursor === undefined ? {} : { cursor }) });
        paths.push(...page.paths);
        cursor = page.cursor ?? null;
      }
      return paths;
    },
  };
}

/** `move(client, {workspaceId, from, to})` and `archive(client, {workspaceId, path})`, for a note or a folder. */
export function gatewayMover(origin, options) {
  const ask = gatewayAsker(origin, options);
  return {
    move: async (client, { workspaceId, from, to }) => await ask(client, workspaceId, "/files/move", { from, to }),
    archive: async (client, { workspaceId, path }) => await ask(client, workspaceId, "/files/move", { from: path, archive: true }),
  };
}

/**
 * `tier(client, {workspaceId, path, kind, visibility, accounts})`: a note's or folder's tier. `list(client,
 * {workspaceId, path, kind, base, grantees})`: its whole list and base, as the share dialog writes them.
 */
export function gatewaySharer(origin, options) {
  const ask = gatewayAsker(origin, options);
  const send = async (client, { workspaceId, ...body }) => await ask(client, workspaceId, "/files/visibility", body);
  return { tier: send, list: send };
}

function gatewayAsker(origin, { fetchImpl = (...args) => fetch(...args), pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  if (typeof origin !== "string" || !origin.startsWith("https://")) throw new Error("The gateway's origin must be an https address.");
  const tokenFor = async (client, workspaceId, rejected = null) => {
    if (!grants.has(client)) grants.set(client, new Map());
    const kept = grants.get(client);
    const asked = kept.get(workspaceId);
    const held = await asked?.catch(() => null);
    if (held && held.accessToken !== rejected && held.expiresAt - Date.now() > 60_000) return held.accessToken;
    // An instance of its own, so this mint never ends a grant the caller holds. Saves sent at once share one mint: each
    // ends the one before it, and a person has 100 an hour.
    if (kept.get(workspaceId) === asked) kept.set(workspaceId, client.action(MINT, { workspaceId, consoleInstanceId: INSTANCE }));
    return (await kept.get(workspaceId)).accessToken;
  };
  /** The pinned workspace, for a persona who is no member of it: their own grant, and its name in the address, as the app does. */
  const pinnedFor = async (client, workspaceId) => {
    const all = await client.query(MINE, {});
    const pin = all.find((one) => one.workspaceId === workspaceId && one.pinned === true);
    const own = all.find((one) => one.pinned !== true);
    return pin && own ? { grantFor: own.workspaceId, prefix: `/@${pin.slug}` } : null;
  };
  return async (client, workspaceId, route, body, { refusal = (status) => CODES[status] ?? null, told = () => {} } = {}) => {
    let status = 0;
    let token = null;
    let code = null;
    let at = { grantFor: workspaceId, prefix: "" };
    try {
      await tokenFor(client, workspaceId);
    } catch (error) {
      const pinned = error?.data?.code === "WORKSPACE_NOT_FOUND" ? await pinnedFor(client, workspaceId) : null;
      if (pinned === null) throw error;
      at = pinned;
    }
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      if (attempt > 0) await pause(1_000 * attempt);
      token = await tokenFor(client, at.grantFor, status === 401 ? token : null);
      const response = await fetchImpl(`${new URL(origin).origin}${at.prefix}${route}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      }).catch(() => null);
      status = response?.status ?? 0;
      if (status === 200) return await response.json();
      told(status);
      code = refusal(status, await response?.json().catch(() => null));
      if (code !== null) break;
    }
    code ??= "STORAGE_UNAVAILABLE";
    throw Object.assign(new Error(`The gateway did not answer ${route} (${code}, HTTP ${status}).`), { data: { code } });
  };
}
