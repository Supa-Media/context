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
  const request = ({ bot, version, all, keepInstructions }) => {
    if (keepInstructions !== undefined && (keepInstructions !== true || all !== undefined || op !== "logins-approve")) throw new TypeError("Instruction edits require approval for one bot");
    if (all !== undefined && (all !== true || !["logins-approve", "logins-withdraw"].includes(op))) throw new TypeError("Shared scope requires explicit approval or withdrawal");
    if (!named(bot) || (op === "logins-approve" ? !named(version) : version !== undefined)) throw new TypeError("Expected bot and, for approval only, version");
    return { op, bot, ...(version === undefined ? {} : { version }), ...(all ? { all } : {}), ...(keepInstructions ? { keepInstructions } : {}) };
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

// A key's app call seals the value. MCP can only request a link to the entry form.
function modelAccount(op) {
  function request({ bot, environment, harness, account, billing, secret, recipient, allow }, link = false) {
    if (!named(bot) || ((op !== "key" || environment !== undefined) && !named(environment))) throw new TypeError("Expected a bot and environment");
    const target = environment === undefined ? { op, bot } : { op, bot, environment };
    if (op === "key" && !link) {
      if (!named(billing) || !named(secret) || (environment !== undefined && billing !== "openrouter-key")) throw new TypeError("Expected model billing and a key");
      return { ...target, billing, secret };
    }
    if (op === "environment-openrouter-share") {
      if (!named(recipient) || typeof allow !== "boolean") throw new TypeError("Expected a recipient and explicit sharing choice");
      return { ...target, recipient, allow };
    }
    if (op === "environment-disconnect") {
      if (!named(harness) || (account !== undefined && !named(account))) throw new TypeError("Expected a model harness and optional account");
      return account === undefined ? { ...target, harness } : { ...target, harness, account };
    }
    return target;
  }
  return {
    ...botControl(op),
    request: input => request(input),
    call: (send, input) => send(request(input)),
    mcp: input => ({ name: "manage", arguments: { action: "area", args: { bot_run: request(input, true) } } }),
  };
}

export const botKey = modelAccount("key");
export const botEnvironmentStatus = modelAccount("environment-status");
export const botEnvironmentDisconnect = modelAccount("environment-disconnect");
export const botEnvironmentOpenRouterShare = modelAccount("environment-openrouter-share");
export * from "./interactions.js";

// The company's AI usage plans and which one each bot runs on (SUPA-240), through the console's signed-in route.
const usagePoolFields = {
  pool: { description: "For set, an object with id, harness, account, models, bots, price, free, personal and enabled. For read and remove, the pool id." },
  window: { type: "string" },
  left_percent: { type: "number" },
  reset_at: { type: "string" },
  source: { type: "string", enum: ["measured", "inferred"] },
  points_per_hour: { type: "number" },
  metered_usd: { type: "number" },
  ended_early: { type: "boolean" },
  bot: { type: "string" },
  model: { type: "string" },
  rank: { type: "number" },
  unsure: { type: "boolean" },
  not_allowed: { type: "boolean" },
  remove: { type: "boolean" },
  changes: {
    type: "array", maxItems: 50,
    items: { type: "object", properties: { pool: { type: "string" }, window: { type: "string" }, points_per_hour: { type: "number" } }, required: ["pool", "window", "points_per_hour"], additionalProperties: false },
  },
  bots: { type: "array", maxItems: 100, items: { type: "string" } },
  on: { type: "boolean" },
};

function usagePoolsAction(op) {
  const made = defineAction({
    id: "usage_pools." + op,
    description: "AI usage pools: " + op,
    path: "/files/usage-pools",
    action: op,
    fields: usagePoolFields,
    agent: { family: "manage", name: "usage_pools", tool: "usage_pools" },
  });
  return {
    ...made,
    mcp: (input) => {
      const { action: _action, ...data } = made.request(input);
      return { name: "manage", arguments: { action: "usage_pools", args: { op, ...data } } };
    },
  };
}

export const usagePoolsList = usagePoolsAction("list");
export const usagePoolsSet = usagePoolsAction("set");
export const usagePoolsRead = usagePoolsAction("read");
export const usagePoolsRemove = usagePoolsAction("remove");
export const usagePoolsRate = usagePoolsAction("rate");
export const usagePoolsPlan = usagePoolsAction("plan");
export const usagePoolsWhatIf = usagePoolsAction("what_if");
export const usagePoolsApply = usagePoolsAction("apply");
export const usagePoolsClear = usagePoolsAction("clear");
export const usagePoolsKill = usagePoolsAction("kill");
