/**
 * One `ws.*` call to a workspace's object from the control plane, through the gateway's door
 * (`apps/mcp/src/workspaceStore/door.js`): the gateway secret, and a ticket signed here for this workspace. The
 * door opens the ticket's workspace's object, never one the caller names, and rewrites the call to name it.
 */

import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { GATEWAY_SECRET_ENV_VAR } from "../gatewayAuth";
import { objectTickets } from "../objectTicket";
import { storageMoverOrigin } from "../storageMover";

export const WORKSPACE_STORE_PATH = "/internal/workspace-store";
const CALL_TIMEOUT_MS = 30_000;

export class ObjectUnreachable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ObjectUnreachable";
  }
}

/** The object answered, and does not know the call: production's app side is updated minutes before its gateway. */
export class ObjectLacksCall extends ObjectUnreachable {
  constructor(op: string) {
    super(`${op}: unknown_op`);
    this.name = "ObjectLacksCall";
  }
}

type Options = { fetchImpl?: typeof fetch; env?: Record<string, string | undefined>; now?: () => number; caller?: string };
/** Who in the control plane is calling, a fixed label the gateway counts (`apps/mcp/src/observability/callCounts.js`). */
const callerLabel = (caller: string | undefined) => (typeof caller === "string" && /^[a-z][a-zA-Z0-9:._-]{0,47}$/.test(caller) ? caller : "convex");


/**
 * A stub-shaped way to one workspace's object (`fetch(request)`, as a Durable Object stub answers), through the
 * door, one ticket for the lot; `null` without the gateway's origin or secret.
 */
export function doorStub(_ctx: ActionCtx, workspaceId: Id<"workspaces">, options: Options = {}): { fetch: (request: Request) => Promise<Response> } | null {
  const env = options.env ?? process.env;
  const origin = storageMoverOrigin(env);
  const secret = env[GATEWAY_SECRET_ENV_VAR];
  if (origin === null || !secret) return null;
  const doFetch = options.fetchImpl ?? fetch;
  // Signed again before it expires: an action can outlive one.
  const ticketNow = objectTickets(workspaceId, { env, now: options.now });
  return {
    async fetch(request: Request) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
      try {
        return await doFetch(`${origin}${WORKSPACE_STORE_PATH}`, {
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
}

/** `call(op, fields)` for one workspace's object; throws `ObjectUnreachable` on any failure (`ObjectLacksCall` for a call it does not know). */
export function objectDoor(ctx: ActionCtx, workspaceId: Id<"workspaces">, options: Options = {}) {
  return callWithStub(doorStub(ctx, workspaceId, options));
}

/** Row and body reads of one store must not sign separate workspace tickets. */
export function callWithStub(stub: ReturnType<typeof doorStub>) {
  return async function call<T = unknown>(op: string, fields: Record<string, unknown> = {}): Promise<T> {
    if (stub === null) throw new ObjectUnreachable("this deployment has no way to the gateway");
    let response: Response;
    try {
      response = await stub.fetch(
        new Request("https://workspace-store.internal/call", {
          method: "POST",
          headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
          body: JSON.stringify(fields),
        }),
      );
    } catch (error) {
      throw new ObjectUnreachable(`${op}: ${error instanceof Error ? error.name : "failed"}`);
    }
    if (response.status === 400 && ((await response.json().catch(() => null)) as { error?: unknown } | null)?.error === "unknown_op") throw new ObjectLacksCall(op);
    if (!response.ok) throw new ObjectUnreachable(`${op}: ${response.status}`);
    return (await response.json()) as T;
  };
}
