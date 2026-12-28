/**
 * `execute`: run one short, confined script that calls a few read-only Context tools in one step (SUPA-501, PR2).
 * The script language is interpreted in-process by `runtime.js`; no eval, no host functions, no new dependency. Inner
 * calls go back through `callToolForSession` so routing, argument checks, privacy and audit apply to each one.
 */
import { ExecuteError, createRuntime } from "./runtime.js";
import { toolError, toolText } from "../results.js";

export const EXECUTE_FLAG = "mcp.readonly-execute";
export const EXECUTE_TOOLS = Object.freeze(["orient", "search", "fetch", "read_note", "read_notes"]);
export const EXECUTE_OUTPUT_BYTES = 16384;

/** Cut a string to `limit` UTF-8 bytes without splitting a surrogate pair, appending the truncation marker. */
export function capOutput(value, limit = EXECUTE_OUTPUT_BYTES) {
  const encoder = new TextEncoder();
  if (encoder.encode(value).length <= limit) return value;
  const marker = "\n[truncated at 16384 bytes]";
  const room = Math.max(0, limit - encoder.encode(marker).length);
  let bytes = 0;
  let end = 0;
  for (const char of value) {
    const size = encoder.encode(char).length;
    if (bytes + size > room) break;
    bytes += size;
    end += char.length;
  }
  return value.slice(0, end) + marker;
}

/** Wait for `promise`, rejecting with a timeout error as soon as `signal` aborts. */
function raceAbort(promise, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new ExecuteError("execution timed out"));
    const onAbort = () => reject(new ExecuteError("execution timed out"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener("abort", onAbort); resolve(value); },
      (error) => { signal.removeEventListener("abort", onAbort); reject(error); },
    );
  });
}

/**
 * Run `args.code` with the five read-only tools. `options.innerCall(name, args, { signal })` returns the MCP result
 * of one inner call; a tool error rejects the script with the same message a direct call would return. The timeout
 * aborts in-flight inner reads through the signal.
 */
export async function toolExecute(_store, args, options = {}) {
  if (typeof args?.code !== "string") return toolError("execute needs code: a string");
  if (args.code.trim() === "") return toolError("execute needs code: a non-empty script");
  if (typeof options?.innerCall !== "function") return toolError("execute is not available on this connection");
  const controller = new AbortController();
  const partials = [];
  // Two searches in one script share a store's search state; run them one after the next, as separate calls are.
  let searchQueue = Promise.resolve();
  const tools = Object.fromEntries(EXECUTE_TOOLS.map((name) => [name, async (inner) => {
    if (controller.signal.aborted) throw new ExecuteError("execution timed out");
    let result;
    try {
      const start = () => Promise.resolve().then(() => options.innerCall(name, inner, { signal: controller.signal }));
      const pending = name === "search" ? (searchQueue = searchQueue.then(start, start)) : start();
      result = await raceAbort(pending, controller.signal);
    } catch (error) {
      if (error instanceof ExecuteError) throw error;
      if (error?.name === "AbortError") throw new ExecuteError("execution timed out");
      console.warn(JSON.stringify({ event: "execute_inner_failed", name: String(name).slice(0, 20), error: String(error?.name ?? "Error").slice(0, 40) }));
      throw new ExecuteError(`${name} failed`);
    }
    if (controller.signal.aborted) throw new ExecuteError("execution timed out");
    const text = (Array.isArray(result?.content) ? result.content : []).map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n");
    if (result?.isError === true) throw new ExecuteError(text || `${name} failed`);
    // Keep returned results so a later error or timeout still delivers the reads whose stored effects happened.
    partials.push(capOutput(text, EXECUTE_OUTPUT_BYTES));
    return text;
  }]));
  const runtime = createRuntime({ tools, onTimeout: () => controller.abort(), ...(options.limits ? { limits: options.limits } : {}) });
  try {
    const { value, logs } = await runtime.run(args.code);
    let output;
    if (typeof value === "string") output = value;
    else if (value === undefined) output = logs.length ? logs.join("\n") : "null";
    else output = JSON.stringify(value);
    if (output === undefined) output = "null";
    return toolText(capOutput(output, EXECUTE_OUTPUT_BYTES));
  } catch (error) {
    let message = error instanceof ExecuteError ? error.message : "execution failed";
    if (!(error instanceof ExecuteError)) console.warn(JSON.stringify({ event: "execute_failed", name: String(error?.name ?? "Error").slice(0, 40) }));
    if (partials.length) message += `\n\nResults returned before the error:\n${partials.join("\n\n")}`;
    return toolError(capOutput(`execute: ${message}`, EXECUTE_OUTPUT_BYTES));
  } finally {
    controller.abort();
  }
}
