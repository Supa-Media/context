/**
 * The AI tab's data: `@context-lc`'s `ai/` folder, read from the tree's front
 * matter through the SDK directory, including nested setups and skills.
 *
 * Gated twice, and neither gate is the staff list: the page draws only for
 * somebody who can edit `@context-lc` (owner or editor there, the people who
 * can write `ai/`), and `folderNotes` itself answers only what that caller's
 * clearance can see. A pinned reader (every account is a `member` of
 * `@context-lc`) is told the page is not theirs and nothing is asked for.
 */

import { useEffect, useState } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { PINNED_CONTEXT_SLUG } from "@context/shared";
import { readFolderDirectory } from "@context/sdk/noteDirectory";
import { useConsoleGrant } from "../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../console/placeholderData";
import { folderNotesUrl, postWithGrant } from "../offline/folderTransport";
import { AI_FOLDER, buildCatalog, type AiCatalog } from "./aiCatalog";

export type AiCatalogState =
  | { kind: "loading" }
  | { kind: "notEditor" }
  | { kind: "unavailable" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; workspaceId: Id<"workspaces">; catalog: AiCatalog; missing: number; truncated: boolean; me: string };

export function canEditAi(role: string | undefined): boolean {
  return role === "owner" || role === "editor";
}

export function useAiCatalog(): { state: AiCatalogState; reload: () => void } {
  const workspaces = useQuery(api.functions.workspaces.listMyWorkspaces, {});
  const folderNotes = useAction(api.functions.folderNotes.folderNotes);
  const grant = useConsoleGrant();
  const [state, setState] = useState<AiCatalogState>({ kind: "loading" });
  const [round, setRound] = useState(0);
  const target = workspaces?.find((workspace) => workspace.slug === PINNED_CONTEXT_SLUG);
  const workspaceId = target && canEditAi(target.role) ? target.workspaceId : null;
  const listed = workspaces !== undefined;
  // Who is signed in, as `promoted_by:` and `made_by:` name them: their handle, which is their own workspace's slug.
  const own = workspaces?.find((workspace) => (workspace as { kind?: string }).kind === "personal");
  const me = own ? `@${own.slug}` : "staff";

  useEffect(() => {
    if (!listed) return;
    if (workspaceId === null) {
      setState({ kind: "notEditor" });
      return;
    }
    let live = true;
    setState((was) => (was.kind === "ready" ? was : { kind: "loading" }));
    void (async () => {
      try {
        const url = folderNotesUrl(MCP_ENDPOINT);
        let legacy = url === null;
        const result = await readFolderDirectory(AI_FOLDER, async (request) => {
          if (!live) throw new Error("cancelled");
          if (!legacy && url !== null) {
            let noGrant = false;
            const answer = await postWithGrant({
              url, body: JSON.stringify(request), retainDenial: true,
              token: async (refresh) => {
                try {
                  return (await grant({ workspaceId }, refresh)).accessToken;
                } catch (error) {
                  if (!refresh) noGrant = true;
                  throw error;
                }
              },
            });
            if (answer?.status === 200) return answer.body;
            // Only a first-page handoff can choose the old reader. Never pass
            // an object cursor to Convex or retry a denial through another store.
            const handoff = answer?.status === 409 && (answer.body as { error?: string } | null)?.error === "not_object";
            if (request.cursor !== undefined || (!noGrant && !handoff)) throw new Error("Folder notes unavailable");
            legacy = true;
          }
          return folderNotes({ workspaceId, ...request });
        });
        if (!live) return;
        if (!result) {
          setState({ kind: "unavailable" });
          return;
        }
        const { notes, missing, truncated } = result;
        setState({ kind: "ready", workspaceId, catalog: buildCatalog(notes), missing, truncated, me });
      } catch (error: unknown) {
        if (live) setState({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
      }
    })();
    return () => {
      live = false;
    };
  }, [listed, workspaceId, folderNotes, grant, round, me]);

  return { state, reload: () => setRound((was) => was + 1) };
}
