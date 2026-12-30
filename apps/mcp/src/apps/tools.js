import { bundledApps } from "./catalog.js";

// Bind shipped code by action ID. Nothing from the workspace selects a
// handler. The workspace switch controls availability, never authority.
export function registerApps(apps) {
  const tools = new Map();
  const nested = new Map();
  const ids = new Set();
  const seen = new Set();
  const plugins = apps.flatMap(({ manifest, description, offMeans, bindings, installation }) => {
    if (ids.has(manifest.id)) throw new Error("Duplicate app " + manifest.id);
    ids.add(manifest.id);
    const names = manifest.actions.map(action => {
      const name = action.mcp.tool;
      if (seen.has(name)) throw new Error("Duplicate app tool " + name);
      seen.add(name);
      const binding = Object.hasOwn(bindings, action.id) && bindings[action.id];
      if (typeof binding?.schema !== "function") throw new Error("Unbound app tool " + name);
      const tool = Object.freeze({ ...binding, name, app: manifest.id, action: action.id });
      if (binding.carrier) {
        if (binding.carrier !== "write_note" || action.permission !== "notes.write") throw new Error("Invalid app carrier");
        nested.set(name, tool);
      } else {
        const schema = tool.schema();
        if (schema.name !== name || (schema.annotations?.readOnlyHint === true) !== (action.permission === "notes.read")) {
          throw new Error("Inconsistent app tool " + name);
        }
        tools.set(name, tool);
      }
      return name;
    });
    return [
      { id: "app-" + manifest.id, name: manifest.name, version: manifest.version,
        surfaces: ["Console", "Connected assistants"], ...installation },
      { id: manifest.id, name: manifest.name + " tools", version: manifest.version,
        tools: names, description, surfaces: ["Connected assistants"], offMeans },
    ];
  });
  return {
    appPlugins: plugins,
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

export const { appPlugins, appToolDefinitions, nestedFields, appTool, withoutDisabledFields } = registerApps(bundledApps);
