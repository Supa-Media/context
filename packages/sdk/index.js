// The transport comes from the host. Nothing here issues a grant or runs a server handler.
import { validateArguments } from "@context/shared/src/texShared/toolArguments.cjs";

const named = (value) => typeof value === "string" && value.trim().length > 0;

/** A named operation on an existing, authenticated endpoint and its MCP equivalent. */
export function defineAction({ id, description, path, action, fields, required = [], agent, handoff }) {
  if (![id, description, path, action].every(named) || !path.startsWith("/") ||
      !fields || Object.hasOwn(fields, "action") || Object.hasOwn(fields, "workspaceId")) {
    throw new TypeError("Expected an SDK action, description, route and input fields");
  }
  if (agent ? handoff !== undefined || !["write", "manage", "send"].includes(agent.family) ||
      !named(agent.name) || !named(agent.tool) : !named(handoff)) {
    throw new TypeError("Declare an MCP action or a human handoff");
  }
  const schema = { type: "object", properties: fields, required, additionalProperties: false };
  function request(input = {}) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Expected an input object");
    const data = { ...input };
    const error = validateArguments(schema, data);
    if (error) throw new TypeError(error);
    return { action, ...data };
  }
  return Object.freeze({
    id, description, path, action, fields, agent, handoff, request,
    call: (send, input) => send(path, request(input)),
    mcp: agent && ((input) => ({ name: agent.family, arguments: { action: agent.name, args: request(input) } })),
  });
}

export { propertyEdit, patchProperties } from "./propertyEdit.js";
export { isWritableProperty, whyNotWritable } from "./writable.js";
export { noteProperties } from "./properties.js";
export { queryNotes, createDataClient } from "./queryNotes.js";
export { queryProjects } from "./projectDirectory.js";
export { diagnoseProject } from "./diagnoseProject.js";

/** The host supplies a signed-in /app/bots/run transport. The gateway checks authority. */
function botControl(op) {
  const request = ({ bot, version }) => {
    if (!named(bot) || (op === "logins-approve" ? !named(version) : version !== undefined)) throw new TypeError("Expected bot and, for approval only, version");
    return version === undefined ? { op, bot } : { op, bot, version };
  };
  return {
    id: "bots." + op, path: "/app/bots/run", action: "bot_run." + op,
    agent: { family: "manage", name: "area", tool: "set_area" },
    request,
    call: (send, input) => send(request(input)),
    mcp: input => ({ name: "manage", arguments: { action: "area", args: { bot_run: request(input) } } }),
  };
}

export const botLoginsStatus = botControl("logins-status");
export const botLoginsApprove = botControl("logins-approve");
export const botLoginsWithdraw = botControl("logins-withdraw");
export const botRestart = botControl("restart");
