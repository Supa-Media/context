/**
 * The thread tools of a bot's own turn on a computer (SUPA-367, docs/decisions/app-and-console/node-runs.md, "A bot's own
 * turn"). Tex keeps a bot's work list and answers for it; a coding tool on a computer reaches Context alone. So the turn's
 * start brings Tex's tools (`botHelpers.js` `workTools`), this run's MCP connection is shown them beside Context's, and a
 * call to one goes to Tex by the turn's id (`TexRoutines.botTurnWork`), which takes it only while that turn runs.
 *
 * Who asks is the run's own grant and nothing else: the workspace object is asked which live turn holds it, on every list
 * and every such call. A helper, a person, another bot and a run that has ended are shown none, and their calls go where
 * they always went.
 */

import { helperOfClient } from "../botRunner/runClient.js";
import { sha256Hex } from "../controlPlane/client.js";
import { TOOL_NAME_ALIASES, toolDefinitions } from "../tools/advertised.js";
import { toolError } from "../tools/results.js";
import { call } from "./jobCalls.js";

const NAME = /^[a-z][a-z0-9_]{1,63}$/;
const MAX_TOOLS = 20;
/** All of them together, as they are kept on the run. */
const MAX_CHARS = 32_000;
const KEYS = new Set(["name", "description", "inputSchema"]);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The tools a start brings, checked, or null. None may have the name of a tool of Context's: it would answer for it. */
export function workToolsOf(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_TOOLS || JSON.stringify(value).length > MAX_CHARS) return null;
  const ours = new Set([...toolDefinitions().map((tool) => tool.name), ...TOOL_NAME_ALIASES.keys()]);
  const names = new Set();
  for (const tool of value) {
    if (!isObject(tool) || Object.keys(tool).some((key) => !KEYS.has(key)) || typeof tool.name !== "string" || !NAME.test(tool.name)) return null;
    if (typeof tool.description !== "string" || !isObject(tool.inputSchema) || tool.inputSchema.type !== "object") return null;
    if (ours.has(tool.name) || names.has(tool.name)) return null;
    names.add(tool.name);
  }
  return value;
}

/** The live turn this session's run is, or null. Throws when it could not be told. */
async function turnOf(env, session) {
  if (helperOfClient(session?.actorClientId) === null || !env?.WORKSPACE_STORE) return null;
  const answer = await call(env, session.workspaceId, "ws.machine.turn", { grantHash: await sha256Hex(session.accessToken) });
  if (answer?.ok !== true) throw new Error("turn unread");
  return answer.turn;
}

/** Lays the turn's tools on the request's store: `list()` and `call(name, args)`, which is null for a tool not of a turn's. */
export function attachTurnTools(store, session, env) {
  if (helperOfClient(session?.actorClientId) === null) return;
  store.turnTools = {
    async execution() {
      const answer = await call(env, session.workspaceId, "ws.machine.turn", { grantHash: await sha256Hex(session.accessToken), execution: true });
      if (answer?.ok !== true || answer.execution === undefined) throw new Error("run unread");
      return answer.execution;
    },
    // A list that can't be told is Context's own tools: the turn still answers, and reads its list again.
    list: async () => (await turnOf(env, session).catch(() => null))?.tools ?? [],
    async call(name, args) {
      if (typeof name !== "string" || !NAME.test(name) || toolDefinitions().some((tool) => tool.name === name) || TOOL_NAME_ALIASES.has(name)) return null;
      let turn;
      try {
        turn = await turnOf(env, session);
      } catch {
        return toolError("That couldn't be asked just now, so nothing was done. Try again in a few seconds.");
      }
      if (!turn?.tools.some((tool) => tool.name === name)) return null;
      const said = await Promise.resolve()
        .then(() => env.TEXTING.botTurnWork({ workspaceId: session.workspaceId, bot: turn.bot, turnId: turn.id, name, args: isObject(args) ? args : {} }))
        .catch(() => null);
      // No answer is not "nothing was done": it may have started.
      if (typeof said?.text !== "string") return toolError("No answer came back, so this may or may not have been done. Look with check_work before you try again.");
      return said.ok === true ? { content: [{ type: "text", text: said.text }] } : toolError(said.text);
    },
  };
}
