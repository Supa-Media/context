import { useEffect } from "react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useQueryWhileSignedIn } from "../../../useQueryWhileSignedIn";
import type { HookRow } from "./PanelBotHook";

export type { HookRow } from "./PanelBotHook";

/** Reads the workspace's saved webhooks and hands them up; drawn only where the page names its workspace. */
export function HookRows({ workspaceId, onRows }: { workspaceId: string; onRows: (rows: readonly HookRow[] | undefined) => void }) {
  const rows = useQueryWhileSignedIn(api.functions.botHooks.botHookList, { workspaceId: workspaceId as Id<"workspaces"> });
  // Handed up only when what they say changes: a new array with the same rows would draw the page again for nothing.
  const said = rows === undefined ? "" : JSON.stringify(rows);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => onRows(rows), [said, onRows]);
  return null;
}
