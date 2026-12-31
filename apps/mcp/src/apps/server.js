import { appReadName } from "../../../../packages/sdk/appId.js";

// Compile trusted bindings at startup. Manifest order is execution order.
// Every stage runs even when a workspace turned the app off, so save integrity
// continues. A hook asks `isOn` before the optional part of its work.
const MAX_STAGE_HANDLERS = 8;

export function bindStages(apps, stages, bindings) {
  const slots = Object.fromEntries(stages.map(stage => [stage, []]));
  const ids = new Set();
  for (const { manifest } of apps) {
    const id = manifest.id;
    if (ids.has(id)) throw new Error("Duplicate app " + id);
    ids.add(id);
    const hooks = Object.hasOwn(bindings, id) ? bindings[id] : {};
    const expected = (manifest.hooks ?? []).filter(stage => Object.hasOwn(slots, stage));
    for (const stage of Object.keys(hooks)) {
      if (!expected.includes(stage)) throw new Error("Undeclared app hook " + id + "." + stage);
    }
    for (const stage of expected) {
      if (!Object.hasOwn(hooks, stage) || typeof hooks[stage] !== "function") throw new Error("Missing app hook " + id + "." + stage);
      if (slots[stage].length >= MAX_STAGE_HANDLERS) throw new Error("Too many app hooks for " + stage);
      slots[stage].push(Object.freeze({ manifest, run: hooks[stage] }));
    }
  }
  for (const id of Object.keys(bindings)) if (!ids.has(id)) throw new Error("Undeclared app " + id);
  for (const stage of stages) Object.freeze(slots[stage]);
  return Object.freeze(slots);
}

// Server code cannot expose a handler without a matching manifest action.
export function bindActions(apps, bindings) {
  const handlers = new Map();
  const ids = new Set();
  for (const { manifest } of apps) {
    if (ids.has(manifest.id)) throw new Error("Duplicate app " + manifest.id);
    ids.add(manifest.id);
    const impl = Object.hasOwn(bindings, manifest.id) ? bindings[manifest.id] : {};
    for (const key of Object.keys(impl)) {
      if (!manifest.actions.some(action => action.id === key)) throw new Error("Undeclared app handler " + key);
    }
    for (const { id, mcp } of manifest.actions) {
      const name = mcp?.tool ?? appReadName(manifest.id, id);
      if (!Object.hasOwn(impl, id) || typeof impl[id] !== "function") throw new Error("Missing handler " + name);
      if (handlers.has(name)) throw new Error("Duplicate app tool " + name);
      handlers.set(name, impl[id]);
    }
  }
  for (const id of Object.keys(bindings)) if (!ids.has(id)) throw new Error("Undeclared app " + id);
  return name => handlers.get(name);
}
