/**
 * One workspace per console grant. The signed-in gateway resolves the reader
 * from that grant; the client never sends an actor, a device path or a job.
 * This deliberately bypasses file caches, downloads and offline mutation queues.
 */
export type DeviceCommand = { op: "list"; parent?: string } | { op: "read"; id: string } | { op: "query"; text: string };
export interface Entry {
  id: string;
  name: string;
  path: string;
  kind: "note" | "folder";
}
export type DeviceAnswer =
  | { kind: "shares"; shares: string[] }
  | { kind: "entries"; entries: Entry[] }
  | { kind: "note"; entry: Entry; markdown: string }
  | { kind: "offline" | "denied" | "failed" | "missing" };

const failed = { kind: "failed" } as const;
const record = (row: unknown): row is Record<string, unknown> => typeof row === "object" && row !== null && !Array.isArray(row);
const id = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 256;

function readEntry(row: unknown): Entry | null {
  // The owner may explicitly select a private root. Private descendants
  // are never part of a share, even inside an explicitly selected folder.
  if (!record(row) || !id(row.id) || !(row.private === false || (row.private === true && row.parent === null))) return null;
  const { name, path, kind } = row;
  if (typeof name !== "string" || typeof path !== "string" || (kind !== "note" && kind !== "folder")) return null;
  return { id: row.id, name, path, kind };
}

function parse(answer: unknown, command?: DeviceCommand): DeviceAnswer {
  if (!record(answer)) return failed;
  if (!command) {
    if (answer.ok !== true || !Array.isArray(answer.shares)) return failed;
    const shares: string[] = [];
    for (const row of answer.shares) {
      if (!record(row) || !id(row.shareId) || !id(row.deviceId)) return failed;
      shares.push(row.shareId);
    }
    return { kind: "shares", shares: [...new Set(shares)] };
  }
  const result = answer.result;
  if (command.op === "read") {
    if (!record(result) || typeof result.markdown !== "string") return failed;
    const entry = readEntry(result.node);
    if (entry?.kind !== "note" || entry.id !== command.id) return failed;
    return { kind: "note", entry, markdown: result.markdown };
  }
  if (!Array.isArray(result)) return failed;
  const entries: Entry[] = [];
  for (const row of result) {
    const entry = readEntry(row);
    if (!entry) return failed;
    entries.push(entry);
  }
  return { kind: "entries", entries };
}

export function deviceSource(
  endpoint: string,
  workspaceId: string,
  token: (refresh: false | { rejected: string }) => Promise<string>,
  send: typeof fetch = globalThis.fetch,
) {
  async function ask(signal: AbortSignal, target?: { shareId: string; command: DeviceCommand }): Promise<DeviceAnswer> {
    if (signal.aborted || !id(workspaceId) || (target && !id(target.shareId))) return failed;
    try {
      const url = new URL(endpoint);
      if (url.protocol !== "https:") return failed;
      const route = target ? "read" : "list";
      const post = (access: string) =>
        send(`${url.origin}/device-workspace/${route}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
          cache: "no-store",
          credentials: "omit",
          redirect: "error",
          body: JSON.stringify({ workspaceId, ...target }),
          signal,
        });
      const access = await token(false);
      if (signal.aborted) return failed;
      let reply = await post(access);
      if (reply.status === 401 && !signal.aborted) {
        const replacement = await token({ rejected: access });
        if (signal.aborted) return failed;
        reply = await post(replacement);
      }
      if (reply.status === 401 || reply.status === 403) return { kind: "denied" };
      if (reply.status === 404 && target) return { kind: "missing" };
      if (reply.status === 503 || reply.status === 504) return { kind: "offline" };
      if (!reply.ok || signal.aborted) return failed;
      return parse(await reply.json(), target?.command);
    } catch {
      return { kind: "offline" };
    }
  }
  return {
    list: (signal: AbortSignal) => ask(signal),
    read: (shareId: string, command: DeviceCommand, signal: AbortSignal) => ask(signal, { shareId, command }),
  };
}
