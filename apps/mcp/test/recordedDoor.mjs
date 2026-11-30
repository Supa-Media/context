/**
 * TEX'S CALLS TO CONTEXT'S DOOR, AS RECORDED REQUESTS.
 *
 * Tex's code lives in Supa-Media/tex. Its Worker reaches Context over the `TexMcp` service binding
 * (`src/http/texMcpDoor.js`): one JSON-RPC 2.0 `tools/call` or `tools/list` POST per call, the person's own grant
 * token in an `Authorization: Bearer` header, the turn's `_meta` (`turn`, `ownRun`, `legacy`, `mailTurn`, `search`)
 * in `params._meta`. These helpers send exactly those requests, so the door's tests prove what the door answers
 * without importing Tex's client. The wire is the contract: if Tex's client sends something else, Tex's own CI
 * (which runs against a pinned Context) is what fails.
 */

import { TEX_MCP_ACTION_PATH, TEX_MCP_CALL_PATH } from "../src/http/texMcpDoor.js";

/** Any origin: a service binding ignores the host and hands the path to the bound entrypoint. */
const BOUND = "https://context-mcp.binding";

/** What a refused or broken answer throws: its HTTP status and a short code, never a body. */
export class DoorError extends Error {
  constructor(status, code) {
    super(`context_mcp_${status}_${code}`);
    this.name = "DoorError";
    this.status = status;
    this.code = code;
  }
}

let ids = 0;

/** One JSON-RPC request to `door` (anything with `fetch`) on `path`, as the person `token` stands for; its `result`. */
export async function doorRpc(door, token, path, method, params) {
  if (typeof token !== "string" || token === "") throw new DoorError(401, "no_grant");
  const id = ++ids;
  const response = await door.fetch(new Request(`${BOUND}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  }));
  let answer = null;
  try {
    answer = await response.json();
  } catch {
    answer = null;
  }
  if (!response.ok) throw new DoorError(response.status, typeof answer?.error === "string" ? answer.error.slice(0, 40) : "refused");
  if (answer === null || typeof answer !== "object" || answer.id !== id || answer.result === null || typeof answer.result !== "object") {
    throw new DoorError(502, "bad_answer");
  }
  return answer.result;
}

/**
 * One `tools/call` over the door: a tool (`action` false, `/tex-mcp/call`) or a Tex action (`action` true,
 * `/tex-mcp/action`), with `meta` as the call's `_meta` when it has any keys.
 */
export function doorCall(door, token, { name, arguments: args = {} }, { action = false, meta = {} } = {}) {
  const _meta = Object.fromEntries(Object.entries(meta ?? {}).filter(([, value]) => value !== undefined && value !== null));
  return doorRpc(door, token, action ? TEX_MCP_ACTION_PATH : TEX_MCP_CALL_PATH, "tools/call", {
    name,
    arguments: args,
    ...(Object.keys(_meta).length > 0 ? { _meta } : {}),
  });
}

/** One `tools/list` over the door, for `shape` "v2" (what `/mcp` lists), "v1" or "all". */
export async function doorList(door, token, { shape = "v2" } = {}) {
  const result = await doorRpc(door, token, TEX_MCP_CALL_PATH, "tools/list", { _meta: { shape } });
  if (!Array.isArray(result.tools)) throw new DoorError(502, "bad_answer");
  return result.tools;
}

/** Open a turn over the door (`tex_turn` op `open`), with the person's words when given; the turn's name. */
export async function doorOpenTurn(door, token, { turn, words } = {}) {
  const result = await doorCall(door, token, { name: "tex_turn", arguments: { op: "open", ...(turn ? { turn } : {}), ...(words ? { words } : {}) } }, { action: true });
  return result?.isError === true ? null : result?.structuredContent?.turn ?? null;
}
