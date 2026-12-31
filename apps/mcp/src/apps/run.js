// Kept outside the schema graph. Read-only clients of the catalog must never
// import the gateway's executable handlers.
import { actionBindings } from "./bindings/actions.js";
import { bundledApps } from "./catalog.js";
import { bindActions } from "./server.js";
import { appTool } from "./tools.js";
import { actionStore } from "./budget.js";
import { admitAppAction } from "./admission.js";
import { toolError } from "../tools/results.js";

const handler = bindActions(bundledApps, actionBindings);

export async function runAppTool(tool, context) {
  const name = tool.carrier ?? tool.name;
  if (appTool(name, context.args) !== tool) throw new Error("Unregistered app tool");
  if (tool.tier === "private" && context.scope !== "private") return toolError("Permission denied: this tool requires full access.");
  const refusal = () => toolError("App operation limit reached. Check the current state before retrying in a minute.");
  if (!await admitAppAction(context.store, tool)) return refusal();
  const store = actionStore(context.store, tool);
  try {
    return await handler(tool.name)({ ...context, store });
  } catch (error) {
    if (error?.code === "WRITE_BUDGET_EXCEEDED") return refusal();
    throw error;
  }
}
