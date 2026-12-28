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
export const DEFAULT_LIMITS = Object.freeze({
  maxCodeBytes: 8192,
  maxToolCalls: 32,
  timeoutMs: 1000,
  maxLoopSteps: 128,
  maxSteps: 20000,
  maxDepth: 24,
});
// Interpreted functions are branded here, in a WeakSet no JSON value can copy (a plain `__userFunction: true`
// field would let JSON.parse forge a callable with an unbounded parameter list).
const userFunctions = new WeakSet();
export const markUserFunction = (fn) => { userFunctions.add(fn); return fn; };
export const isUserFunction = (value) => typeof value === "object" && value !== null && userFunctions.has(value);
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
  if (typeof value === "number" && !Number.isFinite(value)) throw new ExecuteError("value is not a finite number");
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

/** Convert a script value to text within the result budget (bounded, no native array join explosion). */
export function textOf(value, rt, budget = { chars: 0 }, depth = 0) {
  rt.checkDeadline();
  if (depth > 16) throw new ExecuteError("value is nested too deeply");
  const spend = (length) => {
    budget.chars += length;
    if (length > MAX_STRING || budget.chars > MAX_STRING) throw new ExecuteError("text is too large");
  };
  if (typeof value === "string") { spend(value.length); return value; }
  if (value === null) { spend(4); return "null"; }
  if (value === undefined) { spend(9); return "undefined"; }
  if (typeof value === "number" || typeof value === "boolean") { const text = String(value); spend(text.length); return text; }
  if (typeof value === "function" || isUserFunction(value)) { spend(10); return "[function]"; }
  if (Array.isArray(value)) {
    let out = "";
    for (let i = 0; i < value.length; i += 1) {
      if (i > 0) { spend(1); out += ","; }
      const item = value[i];
      if (item === null || item === undefined) continue;
      out += textOf(item, rt, budget, depth + 1);
    }
    return out;
  }
  if (isPlainObject(value)) { spend(15); return "[object Object]"; }
  spend(10);
  return "[function]";
}

/** Convert a script value to a number without native array/object conversion traps. */
export function numberOf(value, rt) {
  rt.checkDeadline();
  if (typeof value === "number") return value;
  if (value === null) return 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") return Number(value);
  if (value === undefined) return NaN;
  if (typeof value === "function" || isUserFunction(value)) return NaN;
  if (Array.isArray(value)) return Number(textOf(value, rt));
  return NaN;
}
