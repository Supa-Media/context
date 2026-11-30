/**
 * @shared's rows, with each note's title as its workspace object reads it now (decided by the owner, 2026-11-02;
 * `docs/decisions/storage-and-credentials/facts-in-objects.md`).
 *
 * The rows come from the live `shares.listSharedWithMe` query, or, behind the `shares.shared-with-me-in-objects` flag,
 * from the person's own object. When the flag is on and that object serves the `shared_to_me` topic, the object's rows
 * are the change signal: each change asks `listSharedWithMe` once, without a live subscription, so the list keeps the
 * same handler, ordering and privacy filter. The live query stays on until that first answer arrives, and comes back
 * whenever the flag is off, the object stops serving, there is no personal workspace, or the one-shot ask fails.
 *
 * A query cannot ask an object, so the titles of notes that live in one come from `sharedTitles.now`, asked when the
 * list's notes change. The rows wait for that first answer, or `TITLE_WAIT_MS`, so a title does not flick from a file
 * name to a heading under the reader's eye; a failed ask leaves the list's own titles.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useAction, useConvex, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useFlag } from "../../flags/useFlag";
import { useObjectAccess } from "../../access/useObjectAccess";
import { withObjectTitles, type ObjectTitle, type SharedItem } from "./sharedInbox";

/** Longest the rows wait for their titles before showing the list's own. */
export const TITLE_WAIT_MS = 2_000;

export const SHARED_FROM_OBJECTS_FLAG = "shares.shared-with-me-in-objects";

/** The person's own (personal, owned) workspace among those listed, or null. */
export function personalWorkspaceId(workspaces: readonly { workspaceId: string; kind: string; role: string }[] | undefined): string | null {
  const own = (workspaces ?? []).filter((workspace) => workspace.kind === "personal" && workspace.role === "owner");
  return own.length === 1 ? own[0].workspaceId : null;
}

/** The list's rows: the live query, or a one-shot ask per change of the person's object's `shared_to_me` rows. */
export function useSharedItems(): SharedItem[] | undefined {
  const on = useFlag(SHARED_FROM_OBJECTS_FLAG);
  const workspaces = useQuery(api.functions.workspaces.listMyWorkspaces, on ? {} : "skip");
  const personal = on ? personalWorkspaceId(workspaces) : null;
  const object = useObjectAccess<unknown[]>("person", personal as Id<"workspaces"> | null, "shared_to_me");
  const [failed, setFailed] = useState(false);
  const signal = on && personal !== null && object.served && !failed ? JSON.stringify(object.rows ?? []) : null;
  const [fetched, setFetched] = useState<SharedItem[] | null>(null);
  const live = useQuery(api.functions.shares.listSharedWithMe, signal !== null && fetched !== null ? "skip" : {}) as SharedItem[] | undefined;
  // Held in a ref so the ask follows the rows, not the identity of the client handed back.
  const convex = useConvex();
  const client = useRef(convex);
  client.current = convex;

  useEffect(() => {
    if (signal === null) return;
    let current = true;
    const query = (client.current as { query?: unknown } | undefined)?.query;
    if (typeof query !== "function") {
      setFailed(true);
      return;
    }
    (client.current as { query: (reference: unknown, args: object) => Promise<unknown> })
      .query(api.functions.shares.listSharedWithMe, {})
      .then((items) => {
        if (current) setFetched(items as SharedItem[]);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [signal]);

  useEffect(() => {
    if (signal === null) setFetched(null);
  }, [signal]);

  return signal !== null && fetched !== null ? fetched : live;
}

export function useSharedWithMe(): SharedItem[] | undefined {
  const items = useSharedItems();
  // Held in a ref so the ask follows the notes listed, not the identity of the function handed back.
  const ask = useRef(useAction(api.functions.sharedTitles.now));
  const [titles, setTitles] = useState<ObjectTitle[]>([]);
  const [settled, setSettled] = useState(false);
  const notes = items === undefined ? null : items.map((item) => `${item.workspaceId}\u0000${item.entryPath}`).sort().join("\u0001");

  useEffect(() => {
    if (notes === null) return;
    let current = true;
    const wait = setTimeout(() => current && setSettled(true), TITLE_WAIT_MS);
    ask.current({})
      .then((answer) => {
        if (current) setTitles(answer as ObjectTitle[]);
      })
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(wait);
        if (current) setSettled(true);
      });
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [notes]);

  return useMemo(() => (items === undefined || !settled ? undefined : withObjectTitles(items, titles)), [items, settled, titles]);
}
