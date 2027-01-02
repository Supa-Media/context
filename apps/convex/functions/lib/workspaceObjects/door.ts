/**
 * The control plane's client for one workspace's object (decided by the owner,
 * 2026-11-01; `docs/decisions/storage-and-credentials/workspace-objects.md`).
 *
 * Only the gateway holds the `WORKSPACE_STORE` binding, so the copy and
 * compare actions reach the object through its door
 * (`apps/mcp/src/workspaceStore/door.js`): the gateway secret, and a ticket
 * signed here for this workspace. The door opens the ticket's workspace and
 * rewrites every `ws.*` call to name it, so a caller cannot reach another's.
 *
 * The client itself is the gateway's (`workspaceClient`), given a stand-in for
 * the binding whose one stub forwards each call to the door: one client shape,
 * not a second one that could drift.
 */

import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { workspaceClient } from "../../../../mcp/src/workspaceStore/api.js";
import { GATEWAY_SECRET_ENV_VAR } from "../gatewayAuth";
import { objectTickets } from "../objectTicket";
import { storageMoverOrigin } from "../storageMover";

const DOOR_PATH = "/internal/workspace-store";
/** One call, as long as a large note's write may take. */
const CALL_TIMEOUT_MS = 30_000;

export type WorkspaceObjectClient = NonNullable<ReturnType<typeof workspaceClient>>;

type Options = {
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
  caller?: string;
  /** Give a call up sooner than `CALL_TIMEOUT_MS`, for a caller somebody waits on. */
  timeoutMs?: number;
  /** Give every call up at this moment, for a caller with one wait over several of them. */
  until?: number;
};
/** Who in the control plane is calling, a fixed label the gateway counts (`apps/mcp/src/observability/callCounts.js`). */
const callerLabel = (caller: string | undefined) => (typeof caller === "string" && /^[a-z][a-zA-Z0-9:._-]{0,47}$/.test(caller) ? caller : "convex");


/** Whether this deployment has a way to the gateway, where the objects are. */
export const gatewayReachable = (env: Record<string, string | undefined> = process.env): boolean => storageMoverOrigin(env) !== null && !!env[GATEWAY_SECRET_ENV_VAR];

/** The client for `workspaceId`'s object, or `null` when this deployment cannot reach the gateway. */
export function consoleWorkspaceClient(_ctx: ActionCtx, workspaceId: Id<"workspaces">, options: Options = {}): WorkspaceObjectClient | null {
  const env = options.env ?? process.env;
  const origin = storageMoverOrigin(env);
  const secret = env[GATEWAY_SECRET_ENV_VAR];
  if (origin === null || !secret) return null;
  const doFetch = options.fetchImpl ?? fetch;
  const ticketNow = objectTickets(workspaceId, { env });
  const stub = {
    async fetch(request: Request): Promise<Response> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(0, Math.min(options.timeoutMs ?? CALL_TIMEOUT_MS, (options.until ?? Infinity) - Date.now())));
      try {
        return await doFetch(`${origin}${DOOR_PATH}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${secret}`,
            "x-workspace-ticket": await ticketNow(),
            "x-tex-call": request.headers.get("x-tex-call") ?? "",
            "x-door-caller": callerLabel(options.caller),
          },
          body: await request.arrayBuffer(),
          signal: controller.signal,
          redirect: "manual",
        });
      } finally {
        clearTimeout(timer);
      }
    },
  };
  // The binding's stand-in: every name opens the one stub above, which the door pins to `workspaceId`.
  const binding = { idFromName: (name: string) => name, get: () => stub };
  return workspaceClient({ WORKSPACE_STORE: binding }, String(workspaceId)) as WorkspaceObjectClient;
}
