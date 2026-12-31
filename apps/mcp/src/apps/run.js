// Kept outside the schema graph. Read-only clients of the catalog must never
// import the gateway's executable handlers.
import { actionBindings } from "./bindings/actions.js";
import { recordAnswer } from "../approvals/recordAnswer.js";
import { bundledApps } from "./catalog.js";
import { bindActions } from "./server.js";
import { appRead, appTool } from "./tools.js";
import { actionStore } from "./budget.js";
import { admitAppAction } from "./admission.js";
import { toolError } from "../tools/results.js";

const handler = bindActions(bundledApps, actionBindings);

/**
 * Context's step that records one answer in a folder's mail and a sheet's row, for the call at hand and once in it. It
 * runs on the call's own store, under its own ceiling, and as the caller: which app asked is said here, not by the app.
 */
export function answerRecorder({ app }, { store, scope, rules, overrides }) {
  let used = false;
  return async (ask, plan, more) => {
    if (used) throw new Error("One call records one answer");
    used = true;
    return recordAnswer([store, scope, rules, overrides], { ...ask, app }, plan, more);
  };
}

export async function runAppTool(tool, context) {
  const name = tool.carrier ?? tool.name;
  if (appTool(name, context.args) !== tool) throw new Error("Unregistered app tool");
  if (tool.tier === "private" && context.scope !== "private") return toolError("Permission denied: this tool requires full access.");
  return admitted(tool, context, () => toolError("App operation limit reached. Check the current state before retrying in a minute."));
}

/** One read for an app's own screens, under the same budget and limits as its tools. Null when a limit is reached. */
export async function runAppRead(read, context) {
  if (appRead(read.app, read.action) !== read) throw new Error("Unregistered app read");
  return admitted(read, context, () => null);
}

async function admitted(tool, context, refusal) {
  if (!await admitAppAction(context.store, tool)) return refusal();
  const store = actionStore(context.store, tool);
  try {
    return await handler(tool.name)({ ...context, store, ...(tool.permission === "notes.write" ? { recordAnswer: answerRecorder(tool, context) } : {}) });
  } catch (error) {
    if (error?.code === "WRITE_BUDGET_EXCEEDED") return refusal();
    throw error;
  }
}
