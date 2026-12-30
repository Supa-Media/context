// The transport comes from the host. Nothing here issues a grant or runs a server handler.
import { dataClient } from "./dataClient.js";
import { queryNotes } from "./queryNotes.js";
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

export * from "./operations.js";
export { diagnoseProject } from "./diagnoseProject.js";
export * from "./interactions.js";

export function createDataClient(send, options) {
  return dataClient(queryNotes, send, options);
}

export { createReadBudget, readNoteRows } from "./readNoteRows.js";
export { readFolderDirectory } from "./noteDirectory.js";
export { personalGrants } from "./personalGrants.js";
