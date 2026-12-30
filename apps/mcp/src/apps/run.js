// Kept outside the schema graph. Read-only clients of the catalog must never
// import the gateway's executable handlers.
import { projectHandlers } from "../projects/handlers.js";
import { bundledApps } from "./catalog.js";

const implementations = { projects: projectHandlers };
const handlers = new Map();
for (const { manifest } of bundledApps) {
  for (const { id, mcp } of manifest.actions) {
    const impl = implementations[manifest.id];
    if (!impl || !Object.hasOwn(impl, id) || typeof impl[id] !== "function") throw new Error("Missing handler " + mcp.tool);
    handlers.set(mcp.tool, impl[id]);
  }
}

export function runAppTool(tool, context) {
  return handlers.get(tool.name)(context);
}
