/**
 * The runtime for `execute` (SUPA-501, PR2). It walks the AST `language.js` parsed, with no host JavaScript evaluation.
 * Only values made by the script are handled: strings, numbers, booleans, null/undefined, arrays, plain objects and
 * interpreted functions. Member access is an allow-list of string/array methods and own plain-object keys; prototype,
 * constructor and host globals are unreachable. Time, call count, loop iterations, recursion and output are capped.
 */
import { ExecuteSyntaxError, parse } from "./language.js";

export class ExecuteError extends Error {
  constructor(message) {
    super(message);
    this.name = "ExecuteError";
  }
}

export const DEFAULT_LIMITS = Object.freeze({
  maxCodeBytes: 8192,
  maxToolCalls: 32,
  maxOutputBytes: 16384,
  timeoutMs: 1000,
  maxLoopSteps: 128,
  maxSteps: 20000,
  maxDepth: 24,
});

const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor", "caller", "callee", "arguments", "call", "apply", "bind", "toString", "valueOf", "toLocaleString", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"]);
const MAX_STRING = 1_000_000;
const clampLimit = (value, fallback, max = Number.MAX_SAFE_INTEGER) => (Number.isSafeInteger(value) && value > 0 ? Math.min(value, max) : fallback);
const truthy = (value) => Boolean(value);
const typeName = (value) => (value === null ? "object" : Array.isArray(value) ? "array" : typeof value);
const isPlainObject = (value) => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};
const checkString = (value, what = "text") => {
  if (typeof value !== "string") throw new ExecuteError(`${what} must be a string`);
  if (value.length > MAX_STRING) throw new ExecuteError(`${what} is too large`);
  return value;
};
const checkIndex = (value) => {
  if (!Number.isInteger(value) || value < 0) throw new ExecuteError("index must be a non-negative integer");
  return value;
};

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
  const wrapped = (...args) => fn(...args);
  wrapped.__host = true;
  return wrapped;
}

function userFunction(node, env) {
  return { __userFunction: true, params: node.params, body: node.body, env };
}

function createGlobals(rt) {
  const g = new Scope(null);
  const tools = {};
  for (const name of Object.keys(rt.tools)) {
    tools[name] = hostFunction(async (args) => {
      if (!isPlainObject(args)) throw new ExecuteError(`tools.${name} takes one object argument`);
      rt.checkCall();
      return rt.invokeTool(name, args);
    });
  }
  const safeJson = Object.freeze({
    parse: hostFunction((text) => {
      checkString(text, "JSON text");
      try { return JSON.parse(text); } catch { throw new ExecuteError("invalid JSON"); }
    }),
    stringify: hostFunction((value, _replacer, space) => {
      try { return JSON.stringify(rt.plain(value), null, typeof space === "number" ? Math.min(space, 10) : undefined); }
      catch { throw new ExecuteError("value cannot be converted to JSON"); }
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
    String: hostFunction((v = "") => (v === undefined ? "" : String(v))),
    Number: hostFunction((v = 0) => Number(v)),
    Boolean: hostFunction((v) => Boolean(v)),
    parseInt: hostFunction((v, radix = 10) => Number.parseInt(String(v), radix)),
    parseFloat: hostFunction((v) => Number.parseFloat(String(v))),
    isNaN: hostFunction((v) => Number.isNaN(Number(v))),
    isFinite: hostFunction((v) => Number.isFinite(Number(v))),
    console: Object.freeze({
      log: hostFunction((...args) => {
        const line = args.map((arg) => (typeof arg === "string" ? arg : rt.stringify(arg))).join(" ");
        rt.logs.push(line.slice(0, 2000));
        if (rt.logs.length > 50) rt.logs.shift();
        return undefined;
      }),
    }),
  };
  for (const [name, value] of Object.entries(globals)) g.declare(name, value, true);
  for (const name of ["eval", "Function", "AsyncFunction", "GeneratorFunction", "fetch", "process", "require", "importScripts", "WebAssembly", "globalThis", "self", "window", "document", "crypto", "WebSocket", "XMLHttpRequest", "setTimeout", "setInterval", "queueMicrotask", "structuredClone", "Object", "Array", "Reflect", "Proxy"]) {
    // These names are never declared; naming one is a plain "is not defined" refusal.
  }
  return g;
}

function checkNumber(value) {
  const numeric = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(numeric)) throw new ExecuteError("expected a finite number");
  return numeric;
}

function stringMethod(value, key) {
  const s = String(value);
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
    concat: (...parts) => s.concat(...parts.map((part) => checkString(part, "text"))),
    repeat: (count = 0) => { if (!Number.isInteger(count) || count < 0 || count > 1000) throw new ExecuteError("repeat count is out of range"); return s.repeat(count); },
    padStart: (length, pad = " ") => s.padStart(length, checkString(pad, "padding").slice(0, 1)),
    padEnd: (length, pad = " ") => s.padEnd(length, checkString(pad, "padding").slice(0, 1)),
    split: (separator, limit) => {
      if (separator === undefined) return [s];
      const found = checkString(separator, "separator");
      const parts = s.split(found);
      return Number.isInteger(limit) ? parts.slice(0, Math.max(0, limit)) : parts;
    },
    replace: (search, replacement) => s.replace(checkString(search, "search"), checkString(replacement, "replacement")),
    replaceAll: (search, replacement) => s.replaceAll(checkString(search, "search"), checkString(replacement, "replacement")),
  };
  if (!Object.hasOwn(methods, key)) return undefined;
  return hostFunction((...args) => methods[key](...args));
}

function arrayMethod(array, key, rt) {
  const methods = {
    join: (separator = ",") => array.join(typeof separator === "string" ? separator : ","),
    slice: (start = 0, end) => array.slice(start, end),
    concat: (...items) => array.concat(...items.filter((item) => Array.isArray(item) ? true : true)),
    includes: (value, from = 0) => array.slice(from).some((item) => item === value),
    indexOf: (value, from = 0) => { for (let i = Math.max(0, from); i < array.length; i += 1) if (array[i] === value) return i; return -1; },
    map: (fn) => { if (!isCallable(fn)) throw new ExecuteError("map takes a function"); return Promise.all(array.map((value, index) => callValue(fn, [value, index], rt))); },
    filter: (fn) => { if (!isCallable(fn)) throw new ExecuteError("filter takes a function"); return Promise.all(array.map(async (value, index) => [value, await callValue(fn, [value, index], rt)])).then((pairs) => pairs.filter(([, keep]) => truthy(keep)).map(([value]) => value)); },
    find: (fn) => { if (!isCallable(fn)) throw new ExecuteError("find takes a function"); return (async () => { for (let i = 0; i < array.length; i += 1) if (truthy(await callValue(fn, [array[i], i], rt))) return array[i]; return undefined; })(); },
    some: (fn) => { if (!isCallable(fn)) throw new ExecuteError("some takes a function"); return (async () => { for (let i = 0; i < array.length; i += 1) if (truthy(await callValue(fn, [array[i], i], rt))) return true; return false; })(); },
    every: (fn) => { if (!isCallable(fn)) throw new ExecuteError("every takes a function"); return (async () => { for (let i = 0; i < array.length; i += 1) if (!truthy(await callValue(fn, [array[i], i], rt))) return false; return true; })(); },
    flat: (depth = 1) => array.flat(Number.isInteger(depth) ? Math.min(depth, 3) : 1),
    findIndex: (fn) => { if (!isCallable(fn)) throw new ExecuteError("findIndex takes a function"); return (async () => { for (let i = 0; i < array.length; i += 1) if (truthy(await callValue(fn, [array[i], i], rt))) return i; return -1; })(); },
  };
  if (!Object.hasOwn(methods, key)) return undefined;
  return hostFunction((...args) => methods[key](...args));
}

const isCallable = (fn) => typeof fn === "function" || Boolean(fn && fn.__userFunction === true);

function getMember(object, key, rt) {
  const name = typeof key === "number" ? String(key) : key;
  if (typeof name !== "string") throw new ExecuteError("property name must be a string");
  if (FORBIDDEN_KEYS.has(name) || name.startsWith("__")) throw new ExecuteError(`property ${JSON.stringify(name)} is not allowed`);
  if (object === null || object === undefined) throw new ExecuteError(`cannot read ${JSON.stringify(name)} of ${object === null ? "null" : "undefined"}`);
  if (typeof object === "string") {
    if (name === "length") return object.length;
    if (/^(?:0|[1-9][0-9]*)$/.test(name)) return key === name ? object[Number(name)] : object[key];
    const method = stringMethod(object, name);
    if (method !== undefined) return method;
    throw new ExecuteError(`string has no ${JSON.stringify(name)}`);
  }
  if (Array.isArray(object)) {
    if (name === "length") return object.length;
    if (/^(?:0|[1-9][0-9]*)$/.test(name)) return object[Number(name)];
    const method = arrayMethod(object, name, rt);
    if (method !== undefined) return method;
    throw new ExecuteError(`array has no ${JSON.stringify(name)}`);
  }
  if (isPlainObject(object)) {
    if (Object.hasOwn(object, name)) return object[name];
    throw new ExecuteError(`object has no ${JSON.stringify(name)}`);
  }
  throw new ExecuteError(`cannot read ${JSON.stringify(name)} of ${typeName(object)}`);
}

async function callValue(fn, args, rt) {
  if (typeof fn === "function") return await fn(...args);
  if (fn && fn.__userFunction === true) {
    if (rt.depth >= rt.limits.maxDepth) throw new ExecuteError("call nesting is too deep");
    rt.depth += 1;
    try {
      const scope = new Scope(fn.env);
      for (let i = 0; i < fn.params.length; i += 1) scope.declare(fn.params[i], args[i]);
      try { await rt.statement(fn.body, scope); }
      catch (flow) {
        if (flow instanceof Flow && flow.kind === "return") return flow.value;
        throw flow;
      }
      return undefined;
    } finally {
      rt.depth -= 1;
    }
  }
  throw new ExecuteError("value is not callable");
}

export class Runtime {
  constructor({ tools, limits = {} } = {}) {
    this.tools = tools ?? {};
    if (!isPlainObject(this.tools)) throw new ExecuteError("tools must be an object");
    this.limits = {
      maxCodeBytes: clampLimit(limits.maxCodeBytes, DEFAULT_LIMITS.maxCodeBytes),
      maxToolCalls: clampLimit(limits.maxToolCalls, DEFAULT_LIMITS.maxToolCalls),
      maxOutputBytes: clampLimit(limits.maxOutputBytes, DEFAULT_LIMITS.maxOutputBytes),
      timeoutMs: clampLimit(limits.timeoutMs, DEFAULT_LIMITS.timeoutMs),
      maxLoopSteps: clampLimit(limits.maxLoopSteps, DEFAULT_LIMITS.maxLoopSteps),
      maxSteps: clampLimit(limits.maxSteps, DEFAULT_LIMITS.maxSteps),
      maxDepth: clampLimit(limits.maxDepth, DEFAULT_LIMITS.maxDepth),
    };
    this.toolCalls = 0;
    this.loopSteps = 0;
    this.steps = 0;
    this.depth = 0;
    this.logs = [];
    this.deadline = 0;
  }

  checkCall() {
    this.toolCalls += 1;
    if (this.toolCalls > this.limits.maxToolCalls) throw new ExecuteError(`tool call limit reached (${this.limits.maxToolCalls})`);
    this.checkDeadline();
  }

  checkDeadline() {
    if (Date.now() > this.deadline) throw new ExecuteError("execution timed out");
  }

  step() {
    this.steps += 1;
    if (this.steps > this.limits.maxSteps) throw new ExecuteError("script is too complex");
    if ((this.steps & 63) === 0) this.checkDeadline();
  }

  loopStep() {
    this.loopSteps += 1;
    if (this.loopSteps > this.limits.maxLoopSteps) throw new ExecuteError(`loop limit reached (${this.limits.maxLoopSteps})`);
    this.checkDeadline();
  }

  stringify(value) {
    try { return JSON.stringify(this.plain(value)); } catch { return String(value); }
  }

  plain(value, depth = 0) {
    if (depth > 32) throw new ExecuteError("result is nested too deeply");
    if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
    if (value === undefined) return null;
    if (Array.isArray(value)) return value.map((item) => this.plain(item, depth + 1));
    if (isPlainObject(value)) {
      const out = {};
      for (const [key, inner] of Object.entries(value)) {
        if (FORBIDDEN_KEYS.has(key) || key.startsWith("__")) continue;
        out[key] = this.plain(inner, depth + 1);
      }
      return out;
    }
    if (value && value.__userFunction === true) throw new ExecuteError("result cannot contain a function");
    return null;
  }

  async statement(node, env) {
    this.step();
    switch (node.type) {
      case "Program": {
        for (const item of node.body) await this.statement(item, env);
        return undefined;
      }
      case "Block": {
        const scope = new Scope(env);
        for (const item of node.body) await this.statement(item, scope);
        return undefined;
      }
      case "Empty": return undefined;
      case "ExpressionStatement": await this.expression(node.expression, env); return undefined;
      case "VariableDeclaration": {
        for (const decl of node.declarations) {
          const value = decl.init === null ? undefined : await this.expression(decl.init, env);
          env.declare(decl.name, await value, node.kind === "const");
        }
        return undefined;
      }
      case "If":
        if (truthy(await this.expression(node.test, env))) return await this.statement(node.consequent, env);
        return node.alternate === null ? undefined : await this.statement(node.alternate, env);
      case "Return": {
        const value = node.value === null ? undefined : await this.expression(node.value, env);
        throw new Flow("return", value);
      }
      case "Break": throw new Flow("break");
      case "Continue": throw new Flow("continue");
      case "ForOf": {
        const iterable = await this.expression(node.iterable, env);
        const items = typeof iterable === "string" ? Array.from(iterable) : Array.isArray(iterable) ? iterable : null;
        if (items === null) throw new ExecuteError("for-of needs an array or string");
        for (const item of items) {
          this.loopStep();
          const scope = new Scope(env);
          scope.declare(node.name, item, false);
          try { await this.statement(node.body, scope); }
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
        if (node.init !== null) scope.declare(node.name, await this.expression(node.init, scope), false);
        for (;;) {
          this.loopStep();
          if (node.test !== null && !truthy(await this.expression(node.test, scope))) break;
          try { await this.statement(node.body, scope); }
          catch (flow) {
            if (flow instanceof Flow && flow.kind === "break") break;
            if (!(flow instanceof Flow && flow.kind === "continue")) throw flow;
          }
          if (node.update !== null) await this.expression(node.update, scope);
        }
        return undefined;
      }
      case "While": {
        for (;;) {
          this.loopStep();
          if (!truthy(await this.expression(node.test, env))) break;
          try { await this.statement(node.body, env); }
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

  async expression(node, env) {
    this.step();
    switch (node.type) {
      case "Literal": return node.value;
      case "Identifier": return env.get(node.name);
      case "Array": {
        const parts = await Promise.all(node.elements.map(async (item) => item.type === "Spread" ? { spread: await this.expression(item.argument, env) } : { value: await this.expression(item, env) }));
        const out = [];
        for (const part of parts) {
          if (!Object.hasOwn(part, "spread")) { out.push(part.value); continue; }
          if (typeof part.spread === "string") out.push(...Array.from(part.spread));
          else if (Array.isArray(part.spread)) out.push(...part.spread);
          else throw new ExecuteError("only arrays and strings can be spread");
        }
        return out;
      }
      case "Object": {
        const pairs = await Promise.all(node.properties.map(async (prop) => prop.spread ? { spread: await this.expression(prop.spread, env) } : { key: prop.key, value: await this.expression(prop.value, env) }));
        const out = {};
        const assign = (key, value) => {
          if (FORBIDDEN_KEYS.has(key) || key.startsWith("__")) throw new ExecuteError(`property ${JSON.stringify(key)} is not allowed`);
          out[key] = value;
        };
        for (const pair of pairs) {
          if (!Object.hasOwn(pair, "spread")) { assign(pair.key, pair.value); continue; }
          if (!isPlainObject(pair.spread)) throw new ExecuteError("only plain objects can be spread");
          for (const [key, value] of Object.entries(pair.spread)) assign(key, value);
        }
        return out;
      }
      case "Function": return userFunction(node, env);
      case "Await": return await this.expression(node.argument, env);
      case "Unary": {
        if (node.op === "typeof") {
          try {
            const value = await this.expression(node.argument, env);
            if (value && value.__userFunction === true) return "function";
            return typeof value;
          } catch { return "undefined"; }
        }
        const value = await this.expression(node.argument, env);
        if (node.op === "!") return !truthy(value);
        if (node.op === "+") return checkNumber(value);
        if (node.op === "-") return -checkNumber(value);
        throw new ExecuteError(`unsupported operator ${node.op}`);
      }
      case "Binary": return await this.binary(node, env);
      case "Conditional": return truthy(await this.expression(node.test, env)) ? await this.expression(node.consequent, env) : await this.expression(node.alternate, env);
      case "Assignment": {
        if (node.left.type !== "Identifier") throw new ExecuteError("can only assign to a variable");
        const right = await this.expression(node.right, env);
        if (node.op === "=") { env.set(node.left.name, right); return right; }
        const current = env.get(node.left.name);
        if (node.op === "+=") { const value = current + right; env.set(node.left.name, value); return value; }
        const left = checkNumber(current), num = checkNumber(right);
        const value = node.op === "-=" ? left - num : node.op === "*=" ? left * num : node.op === "/=" ? left / num : left % num;
        env.set(node.left.name, value);
        return value;
      }
      case "Member": {
        const object = await this.expression(node.object, env);
        const key = node.computed ? await this.expression(node.property, env) : node.property.value;
        return getMember(object, key, this);
      }
      case "Call": {
        const fn = await this.expression(node.callee, env);
        if (!isCallable(fn)) throw new ExecuteError("value is not callable");
        const args = [];
        for (const arg of node.arguments) {
          if (arg.type === "Spread") {
            const value = await this.expression(arg.argument, env);
            if (typeof value === "string") args.push(...Array.from(value));
            else if (Array.isArray(value)) args.push(...value);
            else throw new ExecuteError("only arrays and strings can be spread");
          } else args.push(await this.expression(arg, env));
        }
        return await callValue(fn, args, this);
      }
      default: throw new ExecuteError("unsupported expression");
    }
  }

  async binary(node, env) {
    if (node.op === "&&") { const left = await this.expression(node.left, env); return truthy(left) ? await this.expression(node.right, env) : left; }
    if (node.op === "||") { const left = await this.expression(node.left, env); return truthy(left) ? left : await this.expression(node.right, env); }
    if (node.op === "??") { const left = await this.expression(node.left, env); return left === null || left === undefined ? await this.expression(node.right, env) : left; }
    const left = await this.expression(node.left, env);
    const right = await this.expression(node.right, env);
    switch (node.op) {
      case "+": {
        if (typeof left === "string" || typeof right === "string") return String(left) + String(right);
        return checkNumber(left) + checkNumber(right);
      }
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
      throw new ExecuteError("could not parse script");
    }
    this.deadline = Date.now() + this.limits.timeoutMs;
    const env = createGlobals(this);
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new ExecuteError("execution timed out")), this.limits.timeoutMs); });
    try {
      const execution = (async () => {
        try {
          await this.statement(ast, env);
          return undefined;
        } catch (flow) {
          if (flow instanceof Flow && flow.kind === "return") return flow.value;
          throw flow;
        }
      })();
      const value = await Promise.race([execution, timeout]);
      return { value: value === undefined ? undefined : await this.plain(value), logs: [...this.logs], toolCalls: this.toolCalls };
    } catch (error) {
      if (error instanceof ExecuteError) throw error;
      if (error instanceof Flow) throw new ExecuteError("return outside a function");
      throw new ExecuteError("execution failed");
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createRuntime(options) {
  return new Runtime(options);
}
