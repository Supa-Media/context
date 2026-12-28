/** Bounded value helpers shared by the execute runtime (SUPA-501): caps are checked before allocation. */
export class ExecuteError extends Error {
  constructor(message) {
    super(message);
    this.name = "ExecuteError";
  }
}

export const MAX_STRING = 1_000_000;
export const MAX_ARRAY = 100_000;
export const MAX_JSON_NODES = 200_000;
export const MAX_OBJECT_KEYS = 10_000;
export const safeKey = (name) => JSON.stringify(String(name).slice(0, 80));
export const clampLimit = (value, fallback, max = Number.MAX_SAFE_INTEGER) => (Number.isSafeInteger(value) && value > 0 ? Math.min(value, max) : fallback);
export const typeName = (value) => (value === null ? "object" : Array.isArray(value) ? "array" : typeof value);
export const isPlainObject = (value) => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};
export const checkString = (value, what = "text") => {
  if (typeof value !== "string") throw new ExecuteError(`${what} must be a string`);
  if (value.length > MAX_STRING) throw new ExecuteError(`${what} is too large`);
  return value;
};
export const checkArrayLength = (value, what = "result") => {
  if (value.length > MAX_ARRAY) throw new ExecuteError(`${what} is too large`);
  return value;
};
export function checkJson(value, state = { nodes: 0 }, depth = 0) {
  if (depth > 32) throw new ExecuteError("value is nested too deeply");
  state.nodes += 1;
  if (state.nodes > MAX_JSON_NODES) throw new ExecuteError("value is too large");
  if (typeof value === "string") {
    if (value.length > MAX_STRING) throw new ExecuteError("value is too large");
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_ARRAY) throw new ExecuteError("value is too large");
    for (const item of value) checkJson(item, state, depth + 1);
    return value;
  }
  if (value !== null && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length > MAX_OBJECT_KEYS) throw new ExecuteError("value is too large");
    for (const key of keys) checkJson(value[key], state, depth + 1);
  }
  return value;
}
