// Stdio MCP adapter for the same per-run work lock and claim ledger used by
// the other harnesses. Only fixed work operations, no shell or filesystem tool.
import { createInterface } from "node:readline";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { WAITS_ON, WHICH } from "./blockers.mjs";
const actions = [
  "overview",
  "refresh",
  "list",
  "claim",
  "claimed",
  "verified",
  "blocked",
  "retry",
  "wait",
];
export function argsOf({ action, keys = [], evidence, waits_on, which, deadline, reference, offset = 0 }) {
  if (
    !actions.includes(action) ||
    !Array.isArray(keys) ||
    keys.length > 50 ||
    !keys.every(
      (k) =>
        typeof k === "string" &&
        k.length <= 512 &&
        k.includes(":") &&
        !/\s|\0/.test(k),
    ) ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw Error();
  if (action === "claim" && keys.length) return [action, ...keys];
  if (action === "blocked" && keys.length === 1 &&
      [waits_on, which, deadline, reference].every(v => typeof v === "string" && v.trim() && v.length <= 2048))
    return [action, keys[0], waits_on, which, deadline, reference];
  if (
    ["verified", "retry"].includes(action) &&
    keys.length === 1 &&
    typeof evidence === "string" &&
    evidence.length <= 2048
  )
    return [action, keys[0], evidence];
  if (
    ["overview", "list", "wait", "claimed", "refresh"].includes(action) &&
    !keys.length
  )
    // Refresh once. Later pages must use the same saved view as page one.
    return action === "refresh" ? (offset === 0 ? ["refresh", "--overview"] : ["overview"]) : [action];
  throw Error();
}
const tool = {
  name: "work",
  description:
    "Manage this run’s inbox. Read overview pages by offset. Claim exact keys together. Record evidence per key. Refresh and check for arrivals before exit.",
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: actions },
      keys: { type: "array", items: { type: "string" } },
      evidence: { type: "string" },
      waits_on: { type: "string", enum: [...WAITS_ON], description: "For blocked: what it waits on. If it is none of these, it isn't blocked." },
      which: { type: "string", description: "For blocked: which one. " + WHICH },
      deadline: { type: "string" },
      reference: { type: "string" },
      offset: { type: "integer", minimum: 0 },
    },
    required: ["action"],
    additionalProperties: false,
  },
};
export async function handle(message, execute = promisify(execFile)) {
  const { id, method, params } = message;
  if (id === undefined) return;
  const reply = (result) => ({ id, jsonrpc: "2.0", result });
  if (method === "initialize")
    return reply({
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "inbox", version: "1.0.0" },
    });
  if (method === "ping") return reply({});
  if (method === "tools/list") return reply({ tools: [tool] });
  if (method !== "tools/call" || params?.name !== "work")
    return {
      id,
      jsonrpc: "2.0",
      error: { code: -32601, message: "Unsupported method" },
    };
  try {
    const a = params.arguments;
    const args = argsOf(a);
    const entry = "/usr/local/lib/context-work.mjs";
    const waiting = a.action === "wait";
    const { stdout } = await execute(
      waiting ? "node" : "flock",
      waiting
        ? [entry, ...args]
        : ["-w", "90", "/tmp/botrun/work.lock", "node", entry, ...args],
      {
        // Allow the 90s lock wait in addition to the gateway read.
        timeout: args[0] === "refresh" ? 195000 : 105000,
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    let text = stdout.trim();
    if (["overview", "refresh"].includes(a.action)) {
      // SUPA-317: `work overview` prints the box's budget lines before its rows; they hold no "[".
      const start = Math.max(0, text.indexOf("["));
      const budget = text.slice(0, start).trim();
      const all = JSON.parse(text.slice(start)),
        offset = a.offset ?? 0;
      const rows = all.slice(offset, offset + 20);
      text = JSON.stringify({
        ...(budget ? { budget } : {}),
        rows,
        total: all.length,
        nextOffset:
          offset + rows.length < all.length ? offset + rows.length : null,
      });
    }
    return reply({ content: [{ type: "text", text }] });
  } catch {
    return reply({
      isError: true,
      content: [
        {
          type: "text",
          text: "Work operation failed. Check claimed keys, refresh overview and verify before retrying.",
        },
      ],
    });
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const input = createInterface({ input: process.stdin });
  input.on("line", async (line) => {
    try {
      const res = await handle(JSON.parse(line));
      if (res) console.log(JSON.stringify(res));
    } catch {
      console.log(
        JSON.stringify({
          id: null,
          jsonrpc: "2.0",
          error: { code: -32700, message: "Invalid request" },
        }),
      );
    }
  });
}
