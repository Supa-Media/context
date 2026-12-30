import { useCallback, useEffect, useRef, useState } from "react";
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
}

/** The object's answer for one path, kept with the path it is for. */
type Served = { key: string; list: ShareList | null };

/**
 * The owner's list for one path, and the one way to change it. `undefined` while it loads, for anybody who is not an
 * owner, outside rows mode, and with no workspace: the dialog then draws what it drew before lists existed.
 *
 * The list comes from the live `nodesAccess.shareList` query, or, behind `files.share-cards-in-objects`, from a one-shot
 * ask of the workspace's object (`nodesAccessObjects.shareListNow`) asked once per path and again after each saved
 * write. The live query stays on until the object first answers for the path, and comes back for that path whenever
 * the flag is off, the object does not serve, or the ask fails.
 */
export function useShareGrants(workspaceId: string | null, path: string): ShareGrants | undefined {
  const on = useFlag(SHARE_CARDS_FROM_OBJECTS_FLAG);
  const pathKey = workspaceId === null ? null : `${workspaceId}\u0000${path}`;
  // Bumped after each saved write, so the object's list is asked again for the new version.
  const [saves, setSaves] = useState(0);
  const [served, setServed] = useState<Served | null>(null);
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const askNow = useShareListNow();
  // Held in a ref so the ask follows the path and the saves, not the identity of the function handed back.
  const ask = useRef(askNow);
  ask.current = askNow;

  const asking = on && pathKey !== null && !failed.has(pathKey);
  useEffect(() => {
    if (!asking || pathKey === null || workspaceId === null) return;
    let current = true;
    const fail = () => {
      if (current) setFailed((held) => new Set(held).add(pathKey));
    };
    ask.current({ workspaceId: workspaceId as Id<"workspaces">, path })
      .then((answer) => {
        if (!current) return;
        if (answer.served) setServed({ key: pathKey, list: answer.list });
        else fail();
      })
      .catch(fail);
    return () => {
      current = false;
    };
  }, [asking, pathKey, workspaceId, path, saves]);

  const skipLive = asking && served !== null && served.key === pathKey;
  const live = useQuery(
    api.functions.nodesAccess.shareList,
    workspaceId === null || skipLive ? "skip" : { workspaceId: workspaceId as Id<"workspaces">, path },
  );
  const list = skipLive ? served?.list : live;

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
  if (list === undefined || list === null) return undefined;
  return { list, save, saving };
}
