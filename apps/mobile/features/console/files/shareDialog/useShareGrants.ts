import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useObjectMoves } from "../useObjectMoves";
import { grantProblem, type GrantList, type GrantWrite } from "./grants";

/** The existing share-list transport serves the share dialog and the folder action notice. */
export function useShareListNow() {
  return useAction(api.functions.nodesAccessObjects.shareListNow);
}

type ShareList = NonNullable<FunctionReturnType<typeof api.functions.nodesAccessObjects.shareListNow>["list"]>;

/** What the share dialog is handed to edit one row's list. See `grants.ts`. */
export interface ShareGrants {
  list: GrantList;
  /**
   * Writes a list and its base. Answers once it lands: a sentence to show, or `null`. The write is judged against the
   * row as the list was read (`expectedRow`, its `row` fingerprint), so nobody's change is silently undone.
   */
  save: (write: GrantWrite, expectedVersion: number, expectedRow?: string) => Promise<string | null>;
  /** True while a write is on its way, so the list does not take a second press as a first. */
  saving: boolean;
  /** The notes are on a Mac: people and groups of the workspace only, and no links, which the cloud would have to serve. */
  onMac?: boolean;
}

/** After this the dialog says the list is unavailable; a later answer still shows it. */
const OBJECT_WAIT_MS = 4_000;
type Read = { workspaceId: Id<"workspaces">; path: string; saves: number };
type Result = { read: Read; list: ShareList | null };

/**
 * The owner's list for one path, and the one way to change it. `undefined` while loading, `null` when the
 * list is unavailable. Neither state should offer an owner a different kind of recipient write.
 *
 * Both are the workspace's object's: the list is asked once per path and again after each saved write
 * (`nodesAccessObjects.shareListNow`), and a write goes to it through the gateway (`objectNoteVisibility.ts`).
 * Never carry a result into another path or refresh.
 */
export function useShareGrants(workspaceId: string | null, path: string): ShareGrants | null | undefined {
  const [saves, setSaves] = useState(0);
  const read = useMemo<Read | null>(
    () => (workspaceId === null ? null : { workspaceId: workspaceId as Id<"workspaces">, path, saves }),
    [workspaceId, path, saves],
  );
  const [result, setResult] = useState<Result | null>(null);
  const askNow = useShareListNow();
  const ask = useRef(askNow);
  ask.current = askNow;

  useEffect(() => {
    if (!read) return;
    let current = true;
    const finish = (list: ShareList | null) => {
      clearTimeout(timer);
      if (current) setResult({ read, list });
    };
    const timer = setTimeout(() => finish(null), OBJECT_WAIT_MS);
    ask.current({ workspaceId: read.workspaceId, path: read.path })
      .then(answer => finish(answer.list))
      .catch(() => finish(null));
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [read]);

  const list = result?.read === read ? result?.list : undefined;
  const kind = list?.kind;
  const { shareList } = useObjectMoves();
  const [saving, setSaving] = useState(false);
  const save = useCallback(
    async (write: GrantWrite, _version: number, expectedRow?: string): Promise<string | null> => {
      if (workspaceId === null || kind === undefined) return grantProblem("NOT_FOUND");
      setSaving(true);
      try {
        const problem = await shareList(workspaceId, {
          path,
          kind,
          base: write.base,
          grantees: write.grantees,
          ...(expectedRow === undefined ? {} : { expectedRow }),
        });
        if (problem === null) setSaves((count) => count + 1);
        // Changed elsewhere: the list on screen becomes the one there now, without closing the dialog's field.
        if (problem === "CONFLICT" && read !== null) {
          const now = await ask.current({ workspaceId: read.workspaceId, path }).catch(() => null);
          if (now?.list) setResult((held) => (held?.read === read ? { read, list: now.list } : held));
        }
        return problem === null ? null : grantProblem(problem);
      } catch {
        return grantProblem("UNKNOWN");
      } finally {
        setSaving(false);
      }
    },
    [kind, path, read, shareList, workspaceId],
  );
  if (list === undefined || list === null) return list;
  return { list, save, saving };
}
