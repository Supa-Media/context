import type { MoveWorkspace, MoveWorkspaceReply, MoveWorkspaceRequest } from "@context/desktop-bridge";
import { hostOnServer } from "@context/sdk/operations";

/**
 * A server of the owner's that can keep workspaces, as the app reaches it from any device: through the gateway and that
 * computer's own connection, where the desktop app would use its bridge
 * (docs/decisions/app-and-console/server-hosting.md).
 */
export interface HostingServer {
  id: string;
  name: string;
  /** The workspace it is connected to, which is not the one that moves. */
  workspaceId: string;
  online: boolean;
}

/** What a server says of one workspace. */
export interface ServerHolds {
  here: boolean;
  /** A switch whose answer was lost. */
  pending: "mac" | "cloud" | null;
}

/** `here` is absent until the server has said. */
export type KnownServer = HostingServer & Partial<ServerHolds>;

/** A signed-in call for one workspace, answering the body of a reply that was heard. */
export type ServerSend = (path: string, body: Record<string, unknown>) => Promise<unknown>;

export interface ServerDoors {
  send: ServerSend;
  /** The owner's yes to the server's request, and where that sends it. */
  yes: (request: string, hosted: string) => Promise<string>;
}

type Rec = Record<string, unknown>;
const record = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);

/** The servers in one workspace's list that are this person's own and can keep a workspace. */
export function serversOf(workspaceId: string, answer: unknown): HostingServer[] {
  if (!record(answer) || !Array.isArray(answer.machines)) return [];
  return answer.machines.filter(record).flatMap(({ id, name, mine, online, facts }) =>
    mine === true && typeof id === "string" && record(facts) && facts.hosts === true
      ? [{ id, name: typeof name === "string" && name !== "" ? name : "Your server", workspaceId, online: online === true }]
      : []);
}

/** Every server this person could move a workspace to. A list that can't be read is one with none in it. */
export async function readServers(workspaces: readonly string[], send: ServerSend): Promise<HostingServer[]> {
  const lists = await Promise.all(workspaces.map(async (workspaceId) =>
    serversOf(workspaceId, await send("/machines/app/list", { workspaceId }).catch(() => null))));
  return lists.flat().sort((a, b) => a.name.localeCompare(b.name));
}

const no = (status: number, message?: string): MoveWorkspaceReply => ({ ok: false, status, ...(message ? { message } : {}) });

function refusal(code: unknown, name: string): MoveWorkspaceReply {
  if (code === "offline") return no(503, `${name} is offline. Start it, then try again.`);
  if (code === "not_supported") return no(409, `${name} runs an older version that can’t keep a workspace. It updates by itself, so try again later.`);
  if (code === "no_answer") return no(503, `${name} didn’t answer. Try again to carry on.`);
  return no(503);
}

type Hosted =
  | { op: "begin" }
  | { op: "finish"; answer: string }
  | { op: "move"; move: MoveWorkspaceRequest["action"]; to?: "mac" | "cloud"; approval?: string };

/** One ask of the server: what it answered, or why nobody heard. */
async function asked(server: HostingServer, hosted: string, send: ServerSend, input: Hosted): Promise<{ body: unknown } | { no: MoveWorkspaceReply }> {
  const reply = await hostOnServer
    .call((path, body) => send(path, { ...body, workspaceId: server.workspaceId }), { ...input, machineId: server.id, hosted })
    .catch(() => null);
  if (!record(reply)) return { no: no(503) };
  if (reply.ok !== true) return { no: refusal(reply.code, server.name) };
  if (reply.status === 200) return { body: reply.body };
  const message = record(reply.body) && typeof reply.body.message === "string" ? reply.body.message : undefined;
  return { no: no(typeof reply.status === "number" ? reply.status : 503, message) };
}

const replyOf = (value: unknown): MoveWorkspaceReply =>
  record(value) && typeof value.ok === "boolean" ? (value as unknown as MoveWorkspaceReply) : no(503);

/** Whether a workspace is on this server, or `null` where the server can't be asked now. */
export async function heldBy(server: HostingServer, hosted: string, send: ServerSend): Promise<ServerHolds | null> {
  const said = await asked(server, hosted, send, { op: "move", move: "status" });
  const reply = "body" in said ? replyOf(said.body) : said.no;
  if (!reply.ok || !record(reply.value)) return null;
  const { here, pending } = reply.value;
  return { here: here === true, pending: pending === "mac" || pending === "cloud" ? pending : null };
}

/** A server as a move sees it: the desktop bridge's own calls, and the way to give it its access first. */
export interface ServerDoor {
  move: MoveWorkspace;
  /** `null` once it is connected, or why it isn't. */
  connect: (hosted: string) => Promise<MoveWorkspaceReply | null>;
}

/**
 * `connect` signs the server in to the workspace: it asks, the owner's session says yes to that one request, and the
 * server spends the answer. Its grant reaches that workspace alone. It is called only for something its owner just
 * pressed (`hostingMoveRun.ts`): what a server says of itself is never a reason to give it anything, so `move` doesn't.
 */
export function serverDoor(server: HostingServer, { send, yes }: ServerDoors): ServerDoor {
  return {
    async connect(hosted) {
      const begun = await asked(server, hosted, send, { op: "begin" });
      if ("no" in begun) return begun.no;
      const said = record(begun.body) ? begun.body : {};
      if (said.connected === true) return null;
      if (typeof said.request !== "string") return no(503);
      const answer = await yes(said.request, hosted).catch(() => null);
      if (answer === null) return no(503, `Context didn’t accept ${server.name}. Try again.`);
      const finished = await asked(server, hosted, send, { op: "finish", answer });
      return "no" in finished ? finished.no : null;
    },
    async move(hosted, request) {
      const { action, ...rest } = request;
      const said = await asked(server, hosted, send, { op: "move", move: action, ...rest });
      return "body" in said ? replyOf(said.body) : said.no;
    },
  };
}
