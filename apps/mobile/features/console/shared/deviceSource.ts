import { isDefinitiveGrantRefusal } from "../../agent/grantRefusal.ts";

/**
 * One workspace per console grant. The signed-in gateway resolves the reader
 * from that grant; the client never sends an actor, a device path or a job.
 * This deliberately bypasses file caches, downloads and offline mutation queues.
 */
export type DeviceCommand = { op: "list"; parent?: string } | { op: "read"; id: string } | { op: "query"; text: string };
export type DeviceChange =
  | { op: "save"; id: string; expected: number; markdown: string }
  | {
      op: "create";
      parent: string;
      name: string;
      kind: "note";
      markdown: string;
    }
  | { op: "create"; parent: string; name: string; kind: "folder" }
  | { op: "move"; id: string; expected: number; parent: string; name: string }
  | { op: "delete"; id: string; expected: number };
export interface Entry {
  version?: number;
  parent?: string | null;
  id: string;
  name: string;
  path: string;
  kind: "note" | "folder";
}
export type DeviceAnswer =
  | { kind: "shares"; shares: string[]; editable?: string[] }
  | { kind: "entries"; entries: Entry[] }
  | { kind: "note"; entry: Entry; markdown: string }
  | { kind: "written"; entry?: Entry }
  | { kind: "uncertain" | "conflict" | "reauth" }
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
  const entry: Entry = { id: row.id, name, path, kind };
  if (typeof row.version === "number" && Number.isSafeInteger(row.version) && row.version >= 1) entry.version = row.version;
  if (id(row.parent) || row.parent === null) entry.parent = row.parent;
  return entry;
}

function parse(answer: unknown, command?: DeviceCommand): DeviceAnswer {
  if (!record(answer)) return failed;
  if (!command) {
    if (answer.ok !== true || !Array.isArray(answer.shares)) return failed;
    const shares: string[] = [];
    const editable: string[] = [];
    for (const row of answer.shares) {
      if (!record(row) || !id(row.shareId) || !id(row.deviceId)) return failed;
      if (shares.includes(row.shareId)) return failed;
      shares.push(row.shareId);
      if (row.editable === true) editable.push(row.shareId);
    }
    return editable.length ? { kind: "shares", shares, editable } : { kind: "shares", shares };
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

const uncertain = { kind: "uncertain" } as const;

function acknowledgment(answer: unknown, change: DeviceChange): DeviceAnswer {
  if (!record(answer) || !record(answer.result)) return uncertain;
  if (change.op === "delete") return answer.result.deleted === change.id ? { kind: "written" } : uncertain;
  const entry = readEntry(answer.result);
  if (!entry?.version || entry.kind !== (change.op === "create" ? change.kind : "note")) return uncertain;
  if (change.op !== "create" && (entry.id !== change.id || entry.version !== change.expected + 1)) return uncertain;
  if (change.op !== "save" && entry.parent !== change.parent) return uncertain;
  return { kind: "written", entry };
}

export function deviceSource(
  endpoint: string,
  workspaceId: string,
  token: (refresh: false | { rejected: string }) => Promise<string>,
  send: typeof fetch = globalThis.fetch,
) {
  // A 401 may be a normal token rotation. Refresh on the next read only.
  let rejected: string | undefined;
  type Target = { route: "read"; shareId: string; command: DeviceCommand } | { route: "write"; shareId: string; command: DeviceChange };
  async function ask(signal: AbortSignal, target?: Target): Promise<DeviceAnswer> {
    if (signal.aborted || !id(workspaceId) || (target && !id(target.shareId))) return failed;
    const write = target?.route === "write";
    let sent = false;
    try {
      const url = new URL(endpoint);
      if (url.protocol !== "https:") return failed;
      const route = target?.route ?? "list";
      const post = (access: string) => deviceRequest(url, workspaceId, route, access,
        { shareId: target?.shareId, command: target?.command }, signal, send);
      const refresh = !write && rejected ? { rejected } : false;
      const access = await token(refresh);
      if (refresh && refresh.rejected === rejected) rejected = undefined;
      if (signal.aborted) return failed;
      sent = true;
      let reply = await post(access);
      if (write && reply.status === 401 && !signal.aborted) {
        rejected = access;
        return { kind: "reauth" };
      }
      if (!write && reply.status === 401 && !signal.aborted) {
        const replacement = await token({ rejected: access });
        if (signal.aborted) return failed;
        reply = await post(replacement);
      }
      if (reply.status === 401 || reply.status === 403) return { kind: "denied" };
      if (reply.status === 404 && target) return { kind: "missing" };
      // The computer may already have committed. Never repeat a write, even
      // after a lost reply. Ask the user to check the latest version first.
      if (target?.route === "write") {
        if (reply.status === 409) return { kind: "conflict" };
        if (reply.status === 400 || reply.status === 413) return failed;
        if (!reply.ok || signal.aborted) return uncertain;
        return acknowledgment(await reply.json(), target.command);
      }
      if (reply.status === 503 || reply.status === 504) return { kind: "offline" };
      if (!reply.ok || signal.aborted) return failed;
      return parse(await reply.json(), target?.command);
    } catch (error) {
      if (isDefinitiveGrantRefusal(error)) return { kind: "denied" };
      return write && sent ? uncertain : { kind: "offline" };
    }
  }
  return {
    list: (signal: AbortSignal) => ask(signal),
    write: (shareId: string, command: DeviceChange, signal: AbortSignal) => ask(signal, { route: "write", shareId, command }),
    read: (shareId: string, command: DeviceCommand, signal: AbortSignal) => ask(signal, { route: "read", shareId, command }),
  };
}


// Hosting approval uses the same pinned gateway and no-store transport as shared notes.
function deviceRequest(origin: URL, workspaceId: string, route: "list" | "read" | "write" | "approve",
  access: string, fields: Record<string, unknown>, signal: AbortSignal, send: typeof fetch) {
  return send(`${origin.origin}/device-workspace/${route}`, {
    method: "POST", redirect: "error", credentials: "omit", cache: "no-store", signal,
    headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceId, ...fields }),
  });
}

export async function approveHost(endpoint: string, workspaceId: string, approval: string, access: string, move?: "mac" | "cloud") {
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || !id(workspaceId)) throw new Error("Invalid workspace");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const reply = await deviceRequest(url, workspaceId, "approve", access, move ? { approval, move } : { approval }, controller.signal, globalThis.fetch);
    if (reply.status === 409 || reply.status === 403) {
      const said: unknown = move ? await reply.json().catch(() => null) : null;
      const refusal = record(said) && typeof said.message === "string" ? { refusal: said.message } : {};
      throw Object.assign(new Error("Hosting unavailable"), { hostingStatus: reply.status, ...refusal });
    }
    if (!reply.ok || (await reply.json()).workspaceId !== workspaceId) throw new Error("Hosting unavailable");
  } finally {
    clearTimeout(timer);
  }
}
