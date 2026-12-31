import { registerUI } from "../../../../packages/sdk/ui.js";
import { bundledApps } from "./catalog.js";
import { appReadName } from "../../../../packages/sdk/appId.js";

// Bind shipped code by action ID. Nothing from the workspace selects a
// handler. The workspace switch controls availability, never authority.
export function registerApps(apps) {
  const tools = new Map();
  const nested = new Map();
  const reads = new Map();
  const ids = new Set();
  const privateTools = [];
  const seen = new Set();
  for (const { manifest, bindings } of apps) {
    if (ids.has(manifest.id)) throw new Error("Duplicate app " + manifest.id);
    ids.add(manifest.id);
    for (const action of manifest.actions) {
      const name = action.mcp?.tool ?? appReadName(manifest.id, action.id);
      if (seen.has(name)) throw new Error("Duplicate app tool " + name);
      seen.add(name);
      const binding = Object.hasOwn(bindings, action.id) && bindings[action.id];
      if (typeof binding?.schema !== "function") throw new Error("Unbound app tool " + name);
      if (!action.mcp) {
        reads.set(name, Object.freeze({ schema: binding.schema, name, app: manifest.id, action: action.id, permission: action.permission }));
        continue;
      }
      const { carrier, tier, family } = action.mcp;
      if (!family) throw new Error("Missing app family " + name);
      if (tier === "private") privateTools.push(name);
      const tool = Object.freeze({
        schema: binding.schema, name, app: manifest.id, action: action.id, permission: action.permission, carrier, tier, family,
      });
      if (carrier) {
        if (carrier !== "write_note" || action.permission !== "notes.write") throw new Error("Invalid app carrier");
        nested.set(name, tool);
      } else {
        const schema = tool.schema();
        if (schema.name !== name || (schema.annotations?.readOnlyHint === true) !== (action.permission === "notes.read")) {
          throw new Error("Inconsistent app tool " + name);
        }
        tools.set(name, tool);
      }
    }
  }
  const plugins = registerUI(apps.map(app => app.manifest)).settings;
  return {
    appPlugins: plugins,
    privateAppTools: Object.freeze(privateTools),
    appToolDefinitions: () => Array.from(tools.values(), tool => tool.schema()),
    nestedFields: carrier => Object.fromEntries(Array.from(nested.values()).filter(tool => tool.carrier === carrier)
      .map(tool => [tool.name, tool.schema()])),
    appTool(name, args) {
      if (tools.has(name)) return tools.get(name);
      for (const tool of nested.values()) {
        if (name === tool.carrier && args?.[tool.name] !== undefined) return tool;
      }
      return null;
    },
    /** A read only the app's own screens ask for (`http/appActionRoute.js`), or null. Never a tool. */
    appRead: (app, action) => reads.get(appReadName(app, action)) ?? null,
    withoutDisabledFields(tool, disabled) {
      let properties;
      for (const [name, binding] of nested) {
        if (binding.carrier !== tool.name || !disabled.has(name)) continue;
        properties ??= { ...tool.inputSchema.properties };
        delete properties[name];
      }
      return properties ? { ...tool, inputSchema: { ...tool.inputSchema, properties } } : tool;
    },
  };
}

export const { privateAppTools, appPlugins, appToolDefinitions, nestedFields, appTool, appRead, withoutDisabledFields } = registerApps(bundledApps);
