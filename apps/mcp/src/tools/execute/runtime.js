/**
 * The runtime for `execute` (SUPA-501, PR2). It walks the AST `language.js` parsed, with no host JavaScript evaluation.
 * Only values made by the script are handled: strings, numbers, booleans, null/undefined, arrays, plain objects and
 * interpreted functions. Member access is an allow-list of string/array methods and own plain-object keys; prototype,
 * constructor and host globals are unreachable. Time, call count, loop iterations, recursion and output are capped.
 */
import { ExecuteSyntaxError, parse } from "./language.js";
import {
  ExecuteError, MAX_ARRAY, MAX_JSON_NODES, MAX_OBJECT_KEYS, MAX_STRING,
  checkArrayLength, checkJson, checkString, clampLimit, isPlainObject, isUserFunction, markUserFunction, numberOf, safeKey, textOf, typeName,
} from "./values.js";

export { ExecuteError } from "./values.js";

export const DEFAULT_LIMITS = Object.freeze({
  maxCodeBytes: 8192,
  maxToolCalls: 32,
  timeoutMs: 1000,
  maxLoopSteps: 128,
  maxSteps: 20000,
  maxDepth: 24,
});

const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor", "caller", "callee", "arguments", "call", "apply", "bind", "then", "toString", "valueOf", "toLocaleString", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"]);
const MAX_RESULT_CHARS = 1_000_000;
const truthy = (value) => Boolean(value);
class Flow {
  constructor(kind, value = undefined) { this.kind = kind; this.value = value; }
}

class Scope {
  constructor(parent = null) { this.parent = parent; this.values = new Map(); }
  declare(name, value, constant = false) { this.values.set(name, { value, constant }); }
  find(name) {
    for (let scope = this; scope !== null; scope = scope.parent) if (scope.values.has(name)) return scope;
    return null;
  }
  get(name) {
    const scope = this.find(name);
    if (scope === null) throw new ExecuteError(`${name} is not defined`);
    return scope.values.get(name).value;
  }
  set(name, value) {
    const scope = this.find(name);
    if (scope === null) throw new ExecuteError(`${name} is not defined`);
    const entry = scope.values.get(name);
    if (entry.constant) throw new ExecuteError(`${name} is const and cannot be reassigned`);
    entry.value = value;
  }
}

function hostFunction(fn) {
  return (...args) => fn(...args);
}

function userFunction(node, env) {
  return markUserFunction({ params: node.params, body: node.body, env });
}

function createGlobals(rt) {
  const g = new Scope(null);
  const tools = {};
  for (const name of Object.keys(rt.tools)) {
    tools[name] = hostFunction(async (args) => {
      if (!isPlainObject(args)) throw new ExecuteError(`tools.${name} takes one object argument`);
      rt.checkCall();
      const answer = await rt.invokeTool(name, args);
      rt.checkDeadline();
      if (typeof answer === "string" && answer.length > MAX_STRING) throw new ExecuteError(`tools.${name} result is too large`);
      return answer;
    });
  }
  const safeJson = Object.freeze({
    parse: hostFunction((text) => {
      checkString(text, "JSON text");
      let parsed;
      try { parsed = JSON.parse(text); } catch { throw new ExecuteError("invalid JSON"); }
      return checkJson(parsed);
    }),
    stringify: hostFunction((value, _replacer, space) => {
      let out;
      try { out = JSON.stringify(rt.plain(value), null, typeof space === "number" ? Math.min(space, 10) : undefined); }
      catch (error) {
        if (error instanceof ExecuteError) throw error;
        throw new ExecuteError("value cannot be converted to JSON");
      }
      if (typeof out === "string" && out.length > MAX_STRING) throw new ExecuteError("result is too large");
      return out;
    }),
  });
  const safeMath = Object.freeze({
    min: hostFunction((...nums) => Math.min(...nums.map(checkNumber))),
    max: hostFunction((...nums) => Math.max(...nums.map(checkNumber))),
    floor: hostFunction((n) => Math.floor(checkNumber(n))),
    ceil: hostFunction((n) => Math.ceil(checkNumber(n))),
    round: hostFunction((n) => Math.round(checkNumber(n))),
    abs: hostFunction((n) => Math.abs(checkNumber(n))),
  });
  const promise = Object.freeze({
    all: hostFunction(async (values) => {
      if (!Array.isArray(values)) throw new ExecuteError("Promise.all takes an array");
      return Promise.all(values);
    }),
    allSettled: hostFunction(async (values) => {
      if (!Array.isArray(values)) throw new ExecuteError("Promise.allSettled takes an array");
      return Promise.allSettled(values);
    }),
    resolve: hostFunction((value) => Promise.resolve(value)),
  });
  const globals = {
    tools,
    Promise: promise,
    JSON: safeJson,
    Math: safeMath,
    String: hostFunction((v = "") => textOf(v, rt)),
    Number: hostFunction((v = 0) => numberOf(v, rt)),
    Boolean: hostFunction((v) => Boolean(v)),
    parseInt: hostFunction((v, radix = 10) => Number.parseInt(textOf(v, rt), radix)),
    parseFloat: hostFunction((v) => Number.parseFloat(textOf(v, rt))),
    isNaN: hostFunction((v) => Number.isNaN(numberOf(v, rt))),
    isFinite: hostFunction((v) => Number.isFinite(numberOf(v, rt))),
    console: Object.freeze({
      log: hostFunction((...args) => {
        rt.checkDeadline();
        let line = "";
        for (let i = 0; i < args.length; i += 1) {
          const part = typeof args[i] === "string" ? args[i] : rt.stringify(args[i]);
          const separator = i > 0 ? 1 : 0;
          if (line.length + part.length + separator > 2000) {
            const room = Math.max(0, 2000 - line.length - separator);
            line += (i > 0 ? " " : "") + part.slice(0, room) + " \u2026[line truncated]";
            break;
          }
          line += (i > 0 ? " " : "") + part;
        }
        if (rt.logs.length >= 50) { rt.logs.shift(); rt.omittedLogs += 1; }
        rt.logs.push(line);
        return undefined;
      }),
    }),
  };
  for (const [name, value] of Object.entries(globals)) g.declare(name, value, true);
  return g;
}

function checkNumber(value) {
  const numeric = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(numeric)) throw new ExecuteError("expected a finite number");
  return numeric;
}

function stringMethod(value, key) {
  const s = String(value);
  const padLength = (length) => {
    const n = typeof length === "number" ? length : Number(length);
    if (!Number.isFinite(n)) throw new ExecuteError("padding length must be a number");
    const target = Math.max(0, Math.trunc(n));
    if (target > MAX_STRING) throw new ExecuteError("padded text is too large");
    return target;
  };
  const replaceChecked = (all) => (search, replacement) => {
    const from = checkString(search, "search");
    const to = checkString(replacement, "replacement");
    let count = 0;
    if (from === "") count = all ? s.length + 1 : 1;
    else {
      let at = 0;
      for (;;) {
        const found = s.indexOf(from, at);
        if (found === -1) break;
        count += 1;
        at = found + from.length;
        if (!all) break;
        if (s.length + count * (to.length - from.length) > MAX_STRING) throw new ExecuteError("text is too large");
      }
    }
    if (s.length + count * (to.length - from.length) > MAX_STRING) throw new ExecuteError("text is too large");
    const out = all ? s.replaceAll(from, () => to) : s.replace(from, () => to);
    if (out.length > MAX_STRING) throw new ExecuteError("text is too large");
    return out;
  };
  const methods = {
    slice: (start = 0, end) => s.slice(start, end),
    substring: (start = 0, end) => s.substring(start, end),
    substr: (start = 0, length) => s.substr(start, length),
    trim: () => s.trim(),
    trimStart: () => s.trimStart(),
    trimEnd: () => s.trimEnd(),
    toLowerCase: () => s.toLowerCase(),
    toUpperCase: () => s.toUpperCase(),
    includes: (search, from = 0) => s.includes(checkString(search, "search"), from),
    startsWith: (search, from = 0) => s.startsWith(checkString(search, "search"), from),
    endsWith: (search, length) => s.endsWith(checkString(search, "search"), length),
    indexOf: (search, from = 0) => s.indexOf(checkString(search, "search"), from),
    lastIndexOf: (search, from) => s.lastIndexOf(checkString(search, "search"), from),
    charAt: (index = 0) => s.charAt(index),
    concat: (...parts) => {
      const checked = parts.map((part) => checkString(part, "text"));
      const total = checked.reduce((sum, part) => sum + part.length, s.length);
      if (total > MAX_STRING) throw new ExecuteError("text is too large");
      return s.concat(...checked);
    },
    repeat: (count = 0) => {
      if (!Number.isInteger(count) || count < 0 || count > 1000) throw new ExecuteError("repeat count is out of range");
      if (s.length * count > MAX_STRING) throw new ExecuteError("text is too large");
      return s.repeat(count);
    },
    padStart: (length, pad = " ") => {
      const target = padLength(length), filler = checkString(pad, "padding").slice(0, 1) || " ";
      if (s.length >= target) return s;
      if (target > MAX_STRING) throw new ExecuteError("padded text is too large");
      return s.padStart(target, filler);
    },
    padEnd: (length, pad = " ") => {
      const target = padLength(length), filler = checkString(pad, "padding").slice(0, 1) || " ";
      if (s.length >= target) return s;
      if (target > MAX_STRING) throw new ExecuteError("padded text is too large");
      return s.padEnd(target, filler);
    },
    split: (separator, limit) => {
      if (separator === undefined) return [s];
      const found = checkString(separator, "separator");
      if (found === "") {
        if (s.length > MAX_ARRAY) throw new ExecuteError("result is too large");
      } else if (s.length > MAX_ARRAY) {
        let count = 0, at = 0;
        while ((at = s.indexOf(found, at)) !== -1) {
          count += 1;
          if (count > MAX_ARRAY) throw new ExecuteError("result is too large");
          at += found.length;
        }
      }
      const parts = s.split(found);
      checkArrayLength(parts);
      return Number.isInteger(limit) ? parts.slice(0, Math.max(0, limit)) : parts;
    },
    replace: replaceChecked(false),
    replaceAll: replaceChecked(true),
  };
  if (!Object.hasOwn(methods, key)) return undefined;
  return hostFunction((...args) => methods[key](...args));
}

function arrayMethod(array, key, rt, depth = 0) {
  const asText = (item) => {
    if (typeof item === "string") return item;
    if (item === null || item === undefined) return "";
    if (typeof item === "number" || typeof item === "boolean") return String(item);
    throw new ExecuteError("join handles only text, numbers and booleans");
  };
  const methods = {
    join: (separator = ",") => {
      const sep = typeof separator === "string" ? checkString(separator, "separator") : ",";
      let total = 0;
      const parts = array.map((item, index) => {
        const text = asText(item);
        total += text.length + (index > 0 ? sep.length : 0);
        if (total > MAX_STRING) throw new ExecuteError("result is too large");
        return text;
      });
      return parts.join(sep);
    },
    slice: (start = 0, end) => array.slice(start, end),
    concat: (...items) => {
      let total = array.length;
      for (const item of items) {
        total += Array.isArray(item) ? item.length : 1;
        if (total > MAX_ARRAY) throw new ExecuteError("result is too large");
      }
      return array.concat(...items);
    },
    includes: (value, from = 0) => { for (let i = Math.max(0, from); i < array.length; i += 1) if (array[i] === value) return true; return false; },
    indexOf: (value, from = 0) => { for (let i = Math.max(0, from); i < array.length; i += 1) if (array[i] === value) return i; return -1; },
    map: (fn) => { if (!isCallable(fn)) throw new ExecuteError("map takes a function"); return Promise.all(array.map((value, index) => callValue(fn, [value, index], rt, depth + 1))); },
    filter: (fn) => { if (!isCallable(fn)) throw new ExecuteError("filter takes a function"); return Promise.all(array.map(async (value, index) => [value, await callValue(fn, [value, index], rt, depth + 1)])).then((pairs) => pairs.filter(([, keep]) => truthy(keep)).map(([value]) => value)); },
    find: (fn) => { if (!isCallable(fn)) throw new ExecuteError("find takes a function"); return (async () => { for (let i = 0; i < array.length; i += 1) if (truthy(await callValue(fn, [array[i], i], rt, depth + 1))) return array[i]; return undefined; })(); },
    some: (fn) => { if (!isCallable(fn)) throw new ExecuteError("some takes a function"); return (async () => { for (let i = 0; i < array.length; i += 1) if (truthy(await callValue(fn, [array[i], i], rt, depth + 1))) return true; return false; })(); },
    every: (fn) => { if (!isCallable(fn)) throw new ExecuteError("every takes a function"); return (async () => { for (let i = 0; i < array.length; i += 1) if (!truthy(await callValue(fn, [array[i], i], rt, depth + 1))) return false; return true; })(); },
    flat: (depthArg = 1) => {
      const levels = Number.isInteger(depthArg) ? Math.min(depthArg, 3) : 1;
      let total = 0;
      const count = (arr, left) => {
        for (const item of arr) {
          if (Array.isArray(item) && left > 0) count(item, left - 1);
          else {
            total += 1;
            if (total > MAX_ARRAY) throw new ExecuteError("result is too large");
          }
        }
      };
      count(array, levels);
      return checkArrayLength(array.flat(levels));
    },
    findIndex: (fn) => { if (!isCallable(fn)) throw new ExecuteError("findIndex takes a function"); return (async () => { for (let i = 0; i < array.length; i += 1) if (truthy(await callValue(fn, [array[i], i], rt, depth + 1))) return i; return -1; })(); },
  };
  if (!Object.hasOwn(methods, key)) return undefined;
  return hostFunction((...args) => methods[key](...args));
}

const isCallable = (fn) => typeof fn === "function" || isUserFunction(fn);

function getMember(object, key, rt, depth = 0) {
  const name = typeof key === "number" ? String(key) : key;
  if (typeof name !== "string") throw new ExecuteError("property name must be a string");
  if (FORBIDDEN_KEYS.has(name) || name.startsWith("__")) throw new ExecuteError(`property ${safeKey(name)} is not allowed`);
  if (object === null || object === undefined) throw new ExecuteError(`cannot read ${safeKey(name)} of ${object === null ? "null" : "undefined"}`);
  if (typeof object === "string") {
    if (name === "length") return object.length;
    if (/^(?:0|[1-9][0-9]*)$/.test(name)) return key === name ? object[Number(name)] : object[key];
    const method = stringMethod(object, name);
    if (method !== undefined) return method;
    throw new ExecuteError(`string has no ${safeKey(name)}`);
  }
  if (Array.isArray(object)) {
    if (name === "length") return object.length;
    if (/^(?:0|[1-9][0-9]*)$/.test(name)) return object[Number(name)];
    const method = arrayMethod(object, name, rt, depth);
    if (method !== undefined) return method;
    throw new ExecuteError(`array has no ${safeKey(name)}`);
  }
  if (isPlainObject(object)) {
    if (Object.hasOwn(object, name)) return object[name];
    throw new ExecuteError(`object has no ${safeKey(name)}`);
  }
  throw new ExecuteError(`cannot read ${safeKey(name)} of ${typeName(object)}`);
}

async function callValue(fn, args, rt, depth = 0) {
  rt.checkDeadline();
  if (typeof fn === "function") return await fn(...args);
  if (isUserFunction(fn)) {
    if (depth > rt.limits.maxDepth) throw new ExecuteError("call nesting is too deep");
    if (!Array.isArray(fn.params) || fn.params.length > 64) throw new ExecuteError("invalid function");
    const scope = new Scope(fn.env);
    for (let i = 0; i < fn.params.length; i += 1) {
      rt.step();
      if (typeof fn.params[i] !== "string") throw new ExecuteError("invalid function");
      scope.declare(fn.params[i], args[i]);
    }
    try { await rt.statement(fn.body, scope, depth); }
    catch (flow) {
      if (flow instanceof Flow && flow.kind === "return") return flow.value;
      throw flow;
    }
    return undefined;
  }
  throw new ExecuteError("value is not callable");
}
const addValues = (left, right, rt) => {
  if (typeof left === "string" || typeof right === "string") {
    const a = textOf(left, rt), b = textOf(right, rt);
    if (a.length + b.length > MAX_STRING) throw new ExecuteError("text is too large");
    return a + b;
  }
  return checkNumber(left) + checkNumber(right);
};

export class Runtime {
  constructor({ tools, limits = {}, onTimeout = null } = {}) {
    this.tools = tools ?? {};
    if (!isPlainObject(this.tools)) throw new ExecuteError("tools must be an object");
    this.limits = {
      maxCodeBytes: clampLimit(limits.maxCodeBytes, DEFAULT_LIMITS.maxCodeBytes),
      maxToolCalls: clampLimit(limits.maxToolCalls, DEFAULT_LIMITS.maxToolCalls),
      timeoutMs: clampLimit(limits.timeoutMs, DEFAULT_LIMITS.timeoutMs),
      maxLoopSteps: clampLimit(limits.maxLoopSteps, DEFAULT_LIMITS.maxLoopSteps),
      maxSteps: clampLimit(limits.maxSteps, DEFAULT_LIMITS.maxSteps),
      maxDepth: clampLimit(limits.maxDepth, DEFAULT_LIMITS.maxDepth),
    };
    this.onTimeout = typeof onTimeout === "function" ? onTimeout : null;
    this.toolCalls = 0;
    this.loopSteps = 0;
    this.steps = 0;
    this.logs = [];
    this.omittedLogs = 0;
    this.deadline = 0;
    this.expired = false;
  }

  triggerTimeout() {
    if (this.expired) return;
    this.expired = true;
    try { this.onTimeout?.(); }
    catch (error) {
      console.warn(JSON.stringify({ event: "execute_abort_failed", name: String(error?.name ?? "Error").slice(0, 40) }));
    }
  }

  checkCall() {
    this.checkDeadline();
    this.toolCalls += 1;
    if (this.toolCalls > this.limits.maxToolCalls) throw new ExecuteError(`tool call limit reached (${this.limits.maxToolCalls})`);
  }

  checkDeadline() {
    if (this.expired || Date.now() > this.deadline) {
      this.triggerTimeout();
      throw new ExecuteError("execution timed out");
    }
  }

  step() {
    this.checkDeadline();
    this.steps += 1;
    if (this.steps > this.limits.maxSteps) throw new ExecuteError("script is too complex");
  }

  loopStep() {
    this.checkDeadline();
    this.loopSteps += 1;
    if (this.loopSteps > this.limits.maxLoopSteps) throw new ExecuteError(`loop limit reached (${this.limits.maxLoopSteps})`);
  }

  stringify(value) {
    try { return JSON.stringify(this.plain(value)); }
    catch (error) {
      if (error instanceof ExecuteError) throw error;
      console.warn(JSON.stringify({ event: "execute_stringify_failed", name: String(error?.name ?? "Error").slice(0, 40) }));
      return "[unprintable]";
    }
  }

  plain(value, depth = 0, budget = { nodes: 0, chars: 0 }) {
    this.checkDeadline();
    if (depth > 32) throw new ExecuteError("result is nested too deeply");
    if (typeof value === "function" || isUserFunction(value)) throw new ExecuteError("result cannot contain a function");
    budget.nodes += 1;
    if (budget.nodes > MAX_JSON_NODES) throw new ExecuteError("result is too large");
    if (value === null || value === undefined) return null;
    if (typeof value === "number" || typeof value === "boolean") return value;
    if (typeof value === "string") {
      budget.chars += value.length;
      if (value.length > MAX_STRING || budget.chars > MAX_RESULT_CHARS) throw new ExecuteError("result is too large");
      return value;
    }
    if (Array.isArray(value)) {
      if (value.length > MAX_ARRAY) throw new ExecuteError("result is too large");
      return value.map((item) => this.plain(item, depth + 1, budget));
    }
    if (isPlainObject(value)) {
      const entries = Object.entries(value);
      if (entries.length > MAX_OBJECT_KEYS) throw new ExecuteError("result is too large");
      const out = {};
      for (const [key, inner] of entries) {
        if (FORBIDDEN_KEYS.has(key) || key.startsWith("__")) continue;
        budget.chars += key.length + 4;
        if (key.length > MAX_STRING || budget.chars > MAX_RESULT_CHARS) throw new ExecuteError("result is too large");
        out[key] = this.plain(inner, depth + 1, budget);
      }
      return out;
    }
    return null;
  }

  async statement(node, env, depth = 0) {
    this.step();
    switch (node.type) {
      case "Program": {
        for (const item of node.body) await this.statement(item, env, depth);
        return undefined;
      }
      case "Block": {
        const scope = new Scope(env);
        for (const item of node.body) await this.statement(item, scope, depth);
        return undefined;
      }
      case "Empty": return undefined;
      case "ExpressionStatement": await this.expression(node.expression, env, depth); return undefined;
      case "VariableDeclaration": {
        for (const decl of node.declarations) {
          const value = decl.init === null ? undefined : await this.expression(decl.init, env, depth);
          env.declare(decl.name, await value, node.kind === "const");
        }
        return undefined;
      }
      case "If":
        if (truthy(await this.expression(node.test, env, depth))) return await this.statement(node.consequent, env, depth);
        return node.alternate === null ? undefined : await this.statement(node.alternate, env, depth);
      case "Return": {
        const value = node.value === null ? undefined : await this.expression(node.value, env, depth);
        throw new Flow("return", value);
      }
      case "Break": throw new Flow("break");
      case "Continue": throw new Flow("continue");
      case "ForOf": {
        const iterable = await this.expression(node.iterable, env, depth);
        if (typeof iterable === "string" && iterable.length > MAX_ARRAY) throw new ExecuteError("loop value is too large");
        const items = typeof iterable === "string" ? Array.from(iterable) : Array.isArray(iterable) ? iterable : null;
        if (items === null) throw new ExecuteError("for-of needs an array or string");
        for (const item of items) {
          this.loopStep();
          const scope = new Scope(env);
          scope.declare(node.name, item, false);
          try { await this.statement(node.body, scope, depth); }
          catch (flow) {
            if (flow instanceof Flow && flow.kind === "break") break;
            if (flow instanceof Flow && flow.kind === "continue") continue;
            throw flow;
          }
        }
        return undefined;
      }
      case "For": {
        const scope = new Scope(env);
        if (node.init !== null) scope.declare(node.name, await this.expression(node.init, scope, depth), false);
        for (;;) {
          this.loopStep();
          if (node.test !== null && !truthy(await this.expression(node.test, scope, depth))) break;
          try { await this.statement(node.body, scope, depth); }
          catch (flow) {
            if (flow instanceof Flow && flow.kind === "break") break;
            if (!(flow instanceof Flow && flow.kind === "continue")) throw flow;
          }
          if (node.update !== null) await this.expression(node.update, scope, depth);
        }
        return undefined;
      }
      case "While": {
        for (;;) {
          this.loopStep();
          if (!truthy(await this.expression(node.test, env, depth))) break;
          try { await this.statement(node.body, env, depth); }
          catch (flow) {
            if (flow instanceof Flow && flow.kind === "break") break;
            if (!(flow instanceof Flow && flow.kind === "continue")) throw flow;
          }
        }
        return undefined;
      }
      default: throw new ExecuteError("unsupported statement");
    }
  }

  async expression(node, env, depth = 0) {
    this.step();
    switch (node.type) {
      case "Literal": return node.value;
      case "Identifier": return env.get(node.name);
      case "Array": {
        const parts = await Promise.all(node.elements.map(async (item) => item.type === "Spread" ? { spread: await this.expression(item.argument, env, depth) } : { value: await this.expression(item, env, depth) }));
        const out = [];
        for (const part of parts) {
          if (!Object.hasOwn(part, "spread")) { out.push(part.value); continue; }
          if (typeof part.spread === "string") {
            if (part.spread.length > MAX_ARRAY) throw new ExecuteError("result is too large");
            out.push(...Array.from(part.spread));
          } else if (Array.isArray(part.spread)) out.push(...part.spread);
          else throw new ExecuteError("only arrays and strings can be spread");
          if (out.length > MAX_ARRAY) throw new ExecuteError("result is too large");
        }
        return checkArrayLength(out);
      }
      case "Object": {
        const pairs = await Promise.all(node.properties.map(async (prop) => prop.spread ? { spread: await this.expression(prop.spread, env, depth) } : { key: prop.key, value: await this.expression(prop.value, env, depth) }));
        const out = {};
        let count = 0;
        const assign = (key, value) => {
          if (FORBIDDEN_KEYS.has(key) || key.startsWith("__")) throw new ExecuteError(`property ${safeKey(key)} is not allowed`);
          if (!Object.hasOwn(out, key)) count += 1;
          if (count > MAX_OBJECT_KEYS) throw new ExecuteError("result is too large");
          out[key] = value;
        };
        for (const pair of pairs) {
          if (!Object.hasOwn(pair, "spread")) { assign(pair.key, pair.value); continue; }
          if (!isPlainObject(pair.spread)) throw new ExecuteError("only plain objects can be spread");
          const entries = Object.entries(pair.spread);
          if (entries.length > MAX_OBJECT_KEYS) throw new ExecuteError("result is too large");
          for (const [key, value] of entries) assign(key, value);
        }
        return out;
      }
      case "Function": return userFunction(node, env);
      case "Await": return await this.expression(node.argument, env, depth);
      case "Unary": {
        if (node.op === "typeof") {
          if (node.argument.type === "Identifier" && env.find(node.argument.name) === null) return "undefined";
          const value = await this.expression(node.argument, env, depth);
          if (isUserFunction(value)) return "function";
          return typeof value;
        }
        const value = await this.expression(node.argument, env, depth);
        if (node.op === "!") return !truthy(value);
        if (node.op === "+") return checkNumber(value);
        if (node.op === "-") return -checkNumber(value);
        throw new ExecuteError(`unsupported operator ${node.op}`);
      }
      case "Binary": return await this.binary(node, env, depth);
      case "Conditional": return truthy(await this.expression(node.test, env, depth)) ? await this.expression(node.consequent, env, depth) : await this.expression(node.alternate, env, depth);
      case "Assignment": {
        if (node.left.type !== "Identifier") throw new ExecuteError("can only assign to a variable");
        const right = await this.expression(node.right, env, depth);
        if (node.op === "=") { env.set(node.left.name, right); return right; }
        const current = env.get(node.left.name);
        if (node.op === "+=") { const value = addValues(current, right, this); env.set(node.left.name, value); return value; }
        const left = checkNumber(current), num = checkNumber(right);
        const value = node.op === "-=" ? left - num : node.op === "*=" ? left * num : node.op === "/=" ? left / num : left % num;
        env.set(node.left.name, value);
        return value;
      }
      case "Member": {
        const object = await this.expression(node.object, env, depth);
        const key = node.computed ? await this.expression(node.property, env, depth) : node.property.value;
        return getMember(object, key, this, depth);
      }
      case "Call": {
        const fn = await this.expression(node.callee, env, depth);
        if (!isCallable(fn)) throw new ExecuteError("value is not callable");
        const args = [];
        for (const arg of node.arguments) {
          if (arg.type === "Spread") {
            const value = await this.expression(arg.argument, env, depth);
            if (typeof value === "string") {
              if (value.length > MAX_ARRAY) throw new ExecuteError("arguments are too large");
              args.push(...Array.from(value));
            } else if (Array.isArray(value)) args.push(...value);
            else throw new ExecuteError("only arrays and strings can be spread");
          } else args.push(await this.expression(arg, env, depth));
          if (args.length > MAX_ARRAY) throw new ExecuteError("arguments are too large");
        }
        return await callValue(fn, args, this, depth + 1);
      }
      default: throw new ExecuteError("unsupported expression");
    }
  }

  async binary(node, env, depth = 0) {
    if (node.op === "&&") { const left = await this.expression(node.left, env, depth); return truthy(left) ? await this.expression(node.right, env, depth) : left; }
    if (node.op === "||") { const left = await this.expression(node.left, env, depth); return truthy(left) ? left : await this.expression(node.right, env, depth); }
    if (node.op === "??") { const left = await this.expression(node.left, env, depth); return left === null || left === undefined ? await this.expression(node.right, env, depth) : left; }
    const left = await this.expression(node.left, env, depth);
    const right = await this.expression(node.right, env, depth);
    switch (node.op) {
      case "+": return addValues(left, right, this);
      case "-": return checkNumber(left) - checkNumber(right);
      case "*": return checkNumber(left) * checkNumber(right);
      case "/": return checkNumber(left) / checkNumber(right);
      case "%": return checkNumber(left) % checkNumber(right);
      case "**": return checkNumber(left) ** checkNumber(right);
      case "===": return left === right;
      case "!==": return left !== right;
      case "==": return left === right;
      case "!=": return left !== right;
      case "<": return left < right;
      case ">": return left > right;
      case "<=": return left <= right;
      case ">=": return left >= right;
      default: throw new ExecuteError(`unsupported operator ${node.op}`);
    }
  }

  async invokeTool(name, args) {
    return await this.tools[name](args);
  }

  async run(code) {
    const bytes = new TextEncoder().encode(String(code ?? "")).length;
    if (bytes > this.limits.maxCodeBytes) throw new ExecuteError(`code is over ${this.limits.maxCodeBytes} bytes`);
    let ast;
    try { ast = parse(code); }
    catch (error) {
      if (error instanceof ExecuteSyntaxError) throw new ExecuteError(error.message);
      console.warn(JSON.stringify({ event: "execute_parse_failed", name: String(error?.name ?? "Error").slice(0, 40) }));
      throw new ExecuteError("could not parse script");
    }
    this.expired = false;
    this.logs = [];
    this.omittedLogs = 0;
    this.deadline = Date.now() + this.limits.timeoutMs;
    const env = createGlobals(this);
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        this.triggerTimeout();
        reject(new ExecuteError("execution timed out"));
      }, this.limits.timeoutMs);
    });
    try {
      const execution = (async () => {
        try {
          await this.statement(ast, env, 0);
          return undefined;
        } catch (flow) {
          if (flow instanceof Flow && flow.kind === "return") return flow.value;
          throw flow;
        }
      })();
      const value = await Promise.race([execution, timeout]);
      this.checkDeadline();
      const logs = [...(this.omittedLogs > 0 ? [`[${this.omittedLogs} earlier console.log lines omitted]`] : []), ...this.logs];
      return { value: value === undefined ? undefined : this.plain(value), logs, toolCalls: this.toolCalls };
    } catch (error) {
      if (error instanceof ExecuteError) throw error;
      if (error instanceof Flow) throw new ExecuteError("return or loop control outside a function");
      console.warn(JSON.stringify({ event: "execute_runtime_failed", name: String(error?.name ?? "Error").slice(0, 40) }));
      throw new ExecuteError("execution failed");
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createRuntime(options) {
  return new Runtime(options);
}
