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
 * list's notes change. A failed list is a value here (`useQueries`), never a throw: `useQuery` would re-throw it during
 * render and take the whole app down with it (2026-12-22). The same ask names the listed grants that the object judging
 * their workspace refuses (SUPA-93 step 2), and those rows are left out: a grant taken back in the object would only
 * open to a refusal. The rows wait for that first answer, or `TITLE_WAIT_MS`, so a title does not flick from a file
 * name to a heading under the reader's eye; a failed ask leaves the list's own titles.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useAction, useConvex, useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useFlag } from "../../flags/useFlag";
import { useObjectAccess } from "../../access/useObjectAccess";
import { retryShared, useSharedPaused } from "./sharedRetry";
import { withObjectTitles, withoutHiddenGrants, type HiddenGrant, type ObjectTitle, type SharedItem } from "./sharedInbox";

/** Longest the rows wait for their titles before showing the list's own. */
export const TITLE_WAIT_MS = 2_000;

export const SHARED_FROM_OBJECTS_FLAG = "shares.shared-with-me-in-objects";

/** The person's own (personal, owned) workspace among those listed, or null. */
export function personalWorkspaceId(workspaces: readonly { workspaceId: string; kind: string; role: string }[] | undefined): string | null {
  const own = (workspaces ?? []).filter((workspace) => workspace.kind === "personal" && workspace.role === "owner");
  return own.length === 1 ? own[0].workspaceId : null;
}

const NO_QUERIES: RequestForQueries = {};
const LIST_QUERY: RequestForQueries = { list: { query: api.functions.shares.listSharedWithMe, args: {} } };
const WORKSPACES_QUERY: RequestForQueries = { workspaces: { query: api.functions.workspaces.listMyWorkspaces, args: {} } };
const SEEN_QUERY: RequestForQueries = { seenAt: { query: api.functions.sharedInbox.sharedSeenAt, args: {} } };

/** When the reader last opened @shared: `null` = never, `undefined` = not known (loading, or the read failed). */
export function useSharedSeenAt(): number | null | undefined {
  const answer: unknown = useQueries(useSharedPaused() ? NO_QUERIES : SEEN_QUERY).seenAt;
  return answer instanceof Error ? undefined : (answer as number | null | undefined);
}

/** What the list answered: its rows, `undefined` while loading, or the failure. */
type Listed = SharedItem[] | Error | undefined;

/** The list's rows: the live query, or a one-shot ask per change of the person's object's `shared_to_me` rows. */
function useListed(): Listed {
  const on = useFlag(SHARED_FROM_OBJECTS_FLAG);
  const paused = useSharedPaused();
  const asked: unknown = useQueries(on ? WORKSPACES_QUERY : NO_QUERIES).workspaces;
  const workspaces = asked instanceof Error ? undefined : (asked as Parameters<typeof personalWorkspaceId>[0]);
  const personal = on ? personalWorkspaceId(workspaces) : null;
  const object = useObjectAccess<unknown[]>("person", personal as Id<"workspaces"> | null, "shared_to_me");
  const [failed, setFailed] = useState(false);
  const signal = on && personal !== null && object.served && !failed ? JSON.stringify(object.rows ?? []) : null;
  const [fetched, setFetched] = useState<SharedItem[] | null>(null);
  const live = useQueries(paused || (signal !== null && fetched !== null) ? NO_QUERIES : LIST_QUERY).list as Listed;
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

export interface SharedList {
  /** The rows with their titles; `undefined` while they load, or when the list failed. */
  items: SharedItem[] | undefined;
  /** The rows before their titles are asked for, which is all the "something new" mark needs. */
  listed: SharedItem[] | undefined;
  failed: boolean;
  retry: () => void;
}

export function useSharedWithMe(): SharedList {
  const answer = useListed();
  const failed = answer instanceof Error;
  const items = failed ? undefined : answer;
  // Held in a ref so the ask follows the notes listed, not the identity of the function handed back.
  const ask = useRef(useAction(api.functions.sharedTitles.now));
  const [titles, setTitles] = useState<ObjectTitle[]>([]);
  const [hidden, setHidden] = useState<HiddenGrant[]>([]);
  const [settled, setSettled] = useState(false);
  const notes = items === undefined ? null : items.map((item) => `${item.workspaceId}\u0000${item.entryPath}`).sort().join("\u0001");

  useEffect(() => {
    if (notes === null) return;
    let current = true;
    const wait = setTimeout(() => current && setSettled(true), TITLE_WAIT_MS);
    ask.current({ hidden: true })
      .then((answer) => {
        if (!current) return;
        // An older server answers the titles alone.
        const shaped = answer as ObjectTitle[] | { titles: ObjectTitle[]; hidden: HiddenGrant[] };
        setTitles(Array.isArray(shaped) ? shaped : shaped.titles);
        setHidden(Array.isArray(shaped) ? [] : shaped.hidden);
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

  const titled = useMemo(
    () => (items === undefined || !settled ? undefined : withObjectTitles(withoutHiddenGrants(items, hidden), titles)),
    [items, settled, titles, hidden],
  );
  return { items: titled, listed: items, failed, retry: retryShared };
}
