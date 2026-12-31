import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAction, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useFlag } from "../../../flags/useFlag";
import { grantProblem, type GrantList, type GrantWrite } from "./grants";

/** The existing share-list transport serves the share dialog and the folder action notice. */
export function useShareListNow() {
  return useAction(api.functions.nodesAccessObjects.shareListNow);
}

/** The flag that moves the list to the workspace's object (`packages/shared/src/texShared/flags.cjs`). */
export const SHARE_CARDS_FROM_OBJECTS_FLAG = "files.share-cards-in-objects";

type ShareList = NonNullable<FunctionReturnType<typeof api.functions.nodesAccess.shareList>>;

/** What the share dialog is handed to edit one row's list. See `grants.ts`. */
export interface ShareGrants {
  list: GrantList;
  /**
   * Writes a list and its base. Answers once it lands: a sentence to show, or `null`. `expectedRow` is the list's `row`
   * fingerprint, when the server gave one: the write is then judged against that row alone (t_c1t8).
   */
  save: (write: GrantWrite, expectedVersion: number, expectedRow?: string) => Promise<string | null>;
  /** True while a write is on its way, so the list does not take a second press as a first. */
  saving: boolean;
  /** The notes are on a Mac: people and groups of the workspace only, and no links, which the cloud would have to serve. */
  onMac?: boolean;
}

/** A slow object may still answer after the bounded fallback opens. */
const OBJECT_WAIT_MS = 4_000;
type Read = { workspaceId: Id<"workspaces">; path: string; saves: number };
type Result = { read: Read; list: ShareList | null | undefined };

/**
 * The owner's list for one path, and the one way to change it. `undefined` while loading, `null` when the
 * list is unavailable. Neither state should offer an owner a different kind of recipient write.
 *
 * The list comes from the live `nodesAccess.shareList` query, or, behind `files.share-cards-in-objects`, from a one-shot
 * ask of the workspace's object (`nodesAccessObjects.shareListNow`) asked once per path and again after each saved
 * write. The live query only starts on fallback or with the flag off. A served null is final, including a
 * late answer that denies access after a timeout. Never carry a result into another path or refresh.
 */
export function useShareGrants(workspaceId: string | null, path: string): ShareGrants | null | undefined {
  const on = useFlag(SHARE_CARDS_FROM_OBJECTS_FLAG);
  const [saves, setSaves] = useState(0);
  const read = useMemo<Read | null>(
    () => on && workspaceId !== null ? { workspaceId: workspaceId as Id<"workspaces">, path, saves } : null,
    [on, workspaceId, path, saves],
  );
  const [result, setResult] = useState<Result | null>(null);
  const askNow = useShareListNow();
  const ask = useRef(askNow);
  ask.current = askNow;

  useEffect(() => {
    if (!read) return;
    let current = true;
    const finish = (list: ShareList | null | undefined) => {
      clearTimeout(timer);
      if (current) setResult({ read, list });
    };
    const timer = setTimeout(() => finish(undefined), OBJECT_WAIT_MS);
    ask.current({ workspaceId: read.workspaceId, path: read.path })
      .then(answer => finish(answer.served ? answer.list : undefined))
      .catch(() => finish(undefined));
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [read]);

  const answer = result?.read === read ? result : null;
  const fallback = !read || (answer !== null && answer.list === undefined);
  const live = useQuery(
    api.functions.nodesAccess.shareList,
    workspaceId === null || !fallback ? "skip" : { workspaceId: workspaceId as Id<"workspaces">, path },
  );
  const list = fallback ? live : answer?.list;

  const setGrantees = useAction(api.functions.nodesAccessFirst.setGrantees);
  const [saving, setSaving] = useState(false);
  const save = useCallback(
    async (write: GrantWrite, expectedVersion: number, expectedRow?: string): Promise<string | null> => {
      if (workspaceId === null) return grantProblem("NOT_FOUND");
      setSaving(true);
      try {
        const answer = await setGrantees({
          workspaceId: workspaceId as Id<"workspaces">,
          path,
          base: write.base,
          grantees: write.grantees,
          expectedVersion,
          ...(expectedRow === undefined ? {} : { expectedRow }),
        });
        if (!answer.ok) return grantProblem(answer.code);
        setSaves((count) => count + 1);
        return null;
      } catch {
        return grantProblem("UNKNOWN");
      } finally {
        setSaving(false);
      }
    },
    [path, setGrantees, workspaceId],
  );
  if (list === undefined || list === null) return list;
  return { list, save, saving };
}
