/**
 * @shared's rows, with each note's title as its workspace object reads it now (decided by the owner, 2026-11-02;
 * `docs/decisions/storage-and-credentials/facts-in-objects.md`).
 *
 * The rows come from the live `shares.listSharedWithMe` query, or, behind the `shares.shared-with-me-in-objects` flag,
 * from the person's own object. When the flag is on and that object serves the `shared_to_me` topic, the object's rows
 * signal a change. One authenticated action returns the list with object titles and refused grants removed.
 * The live query stops as soon as the object serves and comes back
 * whenever the flag is off, the object stops serving, there is no personal workspace, or the one-shot ask fails.
 *
 * A query cannot ask an object, so the titles of notes that live in one come from `sharedTitles.now`, asked when the
 * list's notes change. A failed list is a value here (`useQueries`), never a throw: `useQuery` would re-throw it during
 * render and take the whole app down with it (2026-12-22). The same ask names the listed grants that the object judging
 * their workspace refuses (SUPA-93 step 2), and those rows are left out: a grant taken back in the object would only
 * open to a refusal. The rows wait for that first answer, or `TITLE_WAIT_MS`, so a title does not flick from a file
 * name to a heading under the reader's eye; a failed ask leaves the list's own titles.
 *
 * The live query reads Convex's rows, which stopped changing when access moved to the workspace objects, so the same
 * answer brings the grants the objects hold (`found`), added here. It is asked for an empty list too, which shows as
 * empty meanwhile. Nothing signals a new one: it is there the next time the app opens.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useAction, useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useFlag } from "../../flags/useFlag";
import { useObjectAccess } from "../../access/useObjectAccess";
import { retryShared, useSharedPaused } from "./sharedRetry";
import { withFoundGrants, withObjectTitles, type ObjectTitle, type SharedItem } from "./sharedInbox";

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
/** What the list answered: its rows, `undefined` while loading, or the failure. */
type Listed = SharedItem[] | Error | undefined;

/** The list's rows: the live query, or a one-shot ask per change of the person's object's `shared_to_me` rows. */
function useListed(ask: () => Promise<unknown>) {
  const on = useFlag(SHARED_FROM_OBJECTS_FLAG);
  const paused = useSharedPaused();
  const asked: unknown = useQueries(on ? WORKSPACES_QUERY : NO_QUERIES).workspaces;
  const workspaces = asked instanceof Error ? undefined : (asked as Parameters<typeof personalWorkspaceId>[0]);
  const personal = on ? personalWorkspaceId(workspaces) : null;
  const object = useObjectAccess<unknown[]>("person", personal as Id<"workspaces"> | null, "shared_to_me");
  const [failed, setFailed] = useState(false);
  const signal = !paused && on && personal !== null && object.served && !failed ? JSON.stringify([personal, object.rows]) : null;
  // A -> B -> A must recheck A. Never reuse rows across a disconnect or account change.
  const request = useMemo(() => signal === null ? null : { signal }, [signal]);
  const [fetched, setFetched] = useState<{ request: object; items: SharedItem[] } | null>(null);
  // Avoid a second list and title check while locating and connecting to the personal object.
  // A refusal, disconnect or failed check goes straight to the live query.
  const connecting = on && !failed && (asked === undefined || (personal !== null && object.pending === true));
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!connecting) {
      setExpired(false);
      return;
    }
    const timer = setTimeout(() => setExpired(true), TITLE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [connecting]);
  const live = useQueries(paused || request || (connecting && !expired) ? NO_QUERIES : LIST_QUERY).list as Listed;
  const latest = useRef(ask);
  latest.current = ask;

  useEffect(() => {
    if (!request) return;
    let current = true;
    const fallback = () => {
      if (current) setFailed(true);
    };
    const wait = setTimeout(fallback, TITLE_WAIT_MS);
    latest.current()
      .then((answer) => {
        const items = (answer as { items?: SharedItem[] })?.items;
        if (!Array.isArray(items)) fallback();
        else if (current) setFetched({ request, items });
      })
      .catch(fallback)
      .finally(() => clearTimeout(wait));
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [request]);

  return { personal: on && asked === undefined ? undefined : personal, live, combined: request && fetched?.request === request ? fetched.items : undefined };
}

export interface SharedList {
  /** Undefined while locating the personal object, null if no object is selected. */
  personal: string | null | undefined;
  /** The rows with their titles; `undefined` while they load, or when the list failed. */
  items: SharedItem[] | undefined;
  /** The badge sees the same checked rows as the list. */
  listed: SharedItem[] | undefined;
  failed: boolean;
  retry: () => void;
}

export function useSharedWithMe(): SharedList {
  const action = useAction(api.functions.sharedTitles.now);
  const { personal, live: answer, combined } = useListed(() => action({ list: true }));
  const failed = answer instanceof Error;
  const items = failed ? undefined : answer;
  // Held in a ref so the ask follows the notes listed, not the identity of the function handed back.
  const ask = useRef(action);
  ask.current = action;
  // Hold a title response only for the exact live list that requested it.
  // Switching back from the object must not flash old titles or revoked grants.
  const keys = items === undefined ? null : JSON.stringify(items.map(item => [
    item.workspaceId, item.entryPath, item.kind === "grant" ? item.noteId : item.token,
  ]));
  const notes = useMemo(() => keys === null ? null : { keys }, [keys]);
  const [titles, setTitles] = useState<ObjectTitle[]>([]);
  const [allowed, setAllowed] = useState(new Set<string>());
  const [found, setFound] = useState<SharedItem[]>([]);
  const [settled, setSettled] = useState<typeof notes>(null);

  useEffect(() => {
    if (notes === null) return;
    let current = true;
    setTitles([]);
    setAllowed(new Set());
    setFound([]);
    const wait = setTimeout(() => current && setSettled(notes), TITLE_WAIT_MS);
    ask.current({ hidden: true })
      .then((answer) => {
        if (!current) return;
        // An omitted or unchecked grant must stay out even if the live list lags a revocation.
        if (Array.isArray(answer)) setTitles(answer);
        else if ("titles" in answer) {
          setTitles(answer.titles);
          setFound(answer.found ?? []);
          setAllowed(new Set((answer.allowed ?? []).map(g => g.workspaceId + "/" + g.noteId)));
        }
      })
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(wait);
        if (current) setSettled(notes);
      });
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [notes]);

  const rows = useMemo(() => {
    if (combined !== undefined) return combined;
    if (items === undefined) return undefined;
    if (notes !== settled) return items.length === 0 ? items : undefined;
    const checked = items.filter(item => item.kind !== "grant" || allowed.has(item.workspaceId + "/" + item.noteId));
    return withFoundGrants(withObjectTitles(checked, titles), found);
  }, [combined, items, notes, settled, titles, allowed, found]);
  return { personal, items: rows, listed: rows, failed, retry: retryShared };
}
