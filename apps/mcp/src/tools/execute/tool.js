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

/**
 * Run `args.code` with the five read-only tools. `options.innerCall(name, args)` returns the MCP result of one
 * inner call; a tool error rejects the script with the same message a direct call would return.
 */
export async function toolExecute(_store, args, options = {}) {
  if (typeof args?.code !== "string") return toolError("execute needs code: a string");
  if (args.code.trim() === "") return toolError("execute needs code: a non-empty script");
  if (typeof options?.innerCall !== "function") return toolError("execute is not available on this connection");
  const tools = Object.fromEntries(EXECUTE_TOOLS.map((name) => [name, async (inner) => {
    const result = await options.innerCall(name, inner);
    const text = (Array.isArray(result?.content) ? result.content : []).map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n");
    if (result?.isError === true) throw new ExecuteError(text || `${name} failed`);
    return text;
  }]));
  const runtime = createRuntime({ tools });
  try {
    const { value, logs } = await runtime.run(args.code);
    let output;
    if (typeof value === "string") output = value;
    else if (value === undefined) output = logs.length ? logs.join("\n") : "null";
    else output = JSON.stringify(value);
    if (output === undefined) output = "null";
    return toolText(capOutput(output, EXECUTE_OUTPUT_BYTES));
  } catch (error) {
    if (error instanceof ExecuteError) return toolError(`execute: ${error.message}`);
    return toolError("execute: execution failed");
  }
}
