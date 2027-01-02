/**
 * One access topic from the objects, for a screen that also has the Convex
 * query for it (`objectAccess.ts`). Every screen asking the same side of the
 * same workspace shares one socket, which subscribes to the union of their
 * topics and closes when the last one leaves.
 *
 *   const object = useObjectAccess("workspace", workspaceId, "members");
 *   const convex = useQuery(api.functions.workspaces.listMembers, object.served || object.pending ? "skip" : { workspaceId });
 *   const members = object.served ? object.rows : convex;
 *
 * A workspace topic or the personal inbox waits briefly for its first answer. A refusal, a
 * timeout or a disconnect that outlasts `RECONNECT_GRACE_MS` hands that topic back to Convex.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../console/placeholderData";
import { gatewayOriginFrom } from "../meetings/gateway";
import { personalGrants } from "@context/sdk/personalGrants";
import { AccessRefusal, openObjectAccess, type AccessSide, type ObjectAccess } from "./objectAccess";

export const TOPIC_WAIT_MS = 1_500;
/**
 * The AI connections list waits longer: its fallback is one Convex list per workspace, and an app opening on the map
 * has a grant, a ticket and a socket to get first, which 1.5 s does not always cover. A refusal still ends it at once.
 */
export const GRANT_LIST_WAIT_MS = 10_000;

type Listener = (rows: unknown | undefined) => void;

interface Shared {
  access: ObjectAccess;
  listeners: Map<string, Set<Listener>>;
  latest: Map<string, unknown>;
}

const sockets = new Map<string, Shared>();

type Mint = ReturnType<typeof useConsoleGrant>;
/** Hooks have distinct callbacks but share an opaque scope for this sign-in. */
const minters = new WeakMap<object, number>();
let mintersSeen = 0;
function minterId(mint: object): number {
  let id = minters.get(mint);
  if (id === undefined) {
    mintersSeen += 1;
    id = mintersSeen;
    minters.set(mint, id);
  }
  return id;
}

function join(key: string, side: AccessSide, workspaceId: Id<"workspaces">, origin: string, mint: Mint, topic: string, listener: Listener): () => void {
  let shared = sockets.get(key);
  if (shared === undefined) {
    const listeners = new Map<string, Set<Listener>>();
    const latest = new Map<string, unknown>();
    const access = openObjectAccess({
      gatewayOrigin: origin,
      side,
      token: async (refresh) => (await mint({ workspaceId }, refresh)).accessToken,
      onTopic: (name, rows) => {
        if (!listeners.has(name)) return;
        if (rows === undefined) latest.delete(name);
        else latest.set(name, rows);
        for (const held of listeners.get(name) ?? []) held(rows);
      },
    });
    shared = { access, listeners, latest };
    sockets.set(key, shared);
  }
  const { listeners, latest, access } = shared;
  const held = listeners.get(topic) ?? new Set<Listener>();
  held.add(listener);
  listeners.set(topic, held);
  access.subscribe([...listeners.keys()]);
  if (latest.has(topic)) listener(latest.get(topic));
  return () => {
    held.delete(listener);
    if (held.size === 0) {
      listeners.delete(topic);
      latest.delete(topic);
    }
    if (listeners.size > 0) return access.subscribe([...listeners.keys()]);
    access.close();
    sockets.delete(key);
  };
}

export interface ObjectTopic<T> {
  /** Whether the object answers this topic now; when false, read Convex. */
  served: boolean;
  /** Waiting for the first topic answer. Ends on refusal, disconnect or timeout. */
  pending?: boolean;
  rows: T | undefined;
  /** One write through the object; rejects with `AccessRefusal("not_served")` when the caller should ask Convex. */
  run: (op: string, args?: Record<string, unknown>) => Promise<unknown>;
}

export function useObjectAccess<T = unknown>(side: AccessSide, workspaceId: Id<"workspaces"> | null | undefined, topic: string): ObjectTopic<T> {
  const mint = useConsoleGrant();
  const origin = gatewayOriginFrom(MCP_ENDPOINT);
  const key = workspaceId && origin && mint.socketScope !== null ? `${minterId(mint.socketScope ?? mint)}:${side}:${workspaceId}${topic === "grant_list" ? ":grants" : ""}` : null;
  // Never carry rows across a workspace or account change, even for the render
  // before the old effect is cleaned up. A -> B -> A also needs a new answer.
  const request = useMemo(() => key === null ? null : { key, topic }, [key, topic]);
  const [answer, setAnswer] = useState<{ request: object; rows: T | undefined } | null>(null);
  const current = answer?.request === request ? answer : null;
  const rows = current?.rows;
  const waitForTopic = side === "workspace" || topic === "shared_to_me" || topic === "connections" || topic === "grant_list";
  const waitMs = topic === personalGrants.topic ? GRANT_LIST_WAIT_MS : TOPIC_WAIT_MS;
  const pending = waitForTopic && request !== null && current === null;

  useEffect(() => {
    if (!request || !workspaceId || origin === null) return;
    const wait = waitForTopic
      ? setTimeout(() => setAnswer({ request, rows: undefined }), waitMs)
      : undefined;
    const leave = join(request.key, side, workspaceId, origin, mint, request.topic, (next) => {
      clearTimeout(wait);
      setAnswer({ request, rows: next as T | undefined });
    });
    return () => {
      clearTimeout(wait);
      leave();
    };
  }, [request, side, workspaceId, origin, mint, waitForTopic, waitMs]);

  const run = useCallback(
    (op: string, args?: Record<string, unknown>) => {
      const shared = key === null ? undefined : sockets.get(key);
      return shared === undefined ? Promise.reject(new AccessRefusal("not_served")) : shared.access.run(op, args);
    },
    [key],
  );
  return { served: rows !== undefined, pending, rows, run };
}

/**
 * A write through the object when it serves `topic`, else the Convex call. A
 * refusal other than `not_served` is the object's answer and is thrown as is.
 */
export async function objectFirst<R>(object: ObjectTopic<unknown>, op: string, args: Record<string, unknown>, convex: () => Promise<R>): Promise<R | unknown> {
  if (!object.served) return convex();
  try {
    return await object.run(op, args);
  } catch (error) {
    if (error instanceof AccessRefusal && error.code === "not_served") return convex();
    throw error;
  }
}

/** For tests: drop every shared socket. */
export function resetObjectAccessForTests() {
  for (const shared of sockets.values()) shared.access.close();
  sockets.clear();
}
