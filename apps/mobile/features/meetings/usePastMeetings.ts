import { useEffect, useState } from "react";
import { useConvex } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";

import { readNoteDirectory } from "@context/sdk/noteDirectory";
import { useConsoleGrant } from "../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../console/placeholderData";
import { folderGateway } from "../offline/folderGateway";
import { folderNotesUrl } from "../offline/folderTransport";
import { isPastMeeting, meetingsFromNotes, type PastMeeting } from "./pastMeetings";

/**
 * The meeting notes in the workspaces the panel names, read from the server's
 * parsed front matter (`folderNotes`, one query a page, never a note body),
 * so a meeting filed from any device is listed.
 *
 * Kept in memory per workspace and asked again at most every
 * `PAST_REFRESH_MS`, so switching tabs or notes redraws at once instead of
 * scanning the tree each time. `null` until the first answer.
 */

export interface PastWorkspace {
  readonly id: string;
  readonly slug: string;
}

export const PAST_REFRESH_MS = 60_000;
const RETRY_MS = 15_000;

const directories = new WeakMap<object, Map<string, { at: number; meetings: PastMeeting[] }>>();

/** `within` is how old an answer may be; one older than that is not given while a new one is asked for. */
export function usePastMeetings(workspaces: readonly PastWorkspace[], within?: number): PastMeeting[] | null {
  const convex = useConvex();
  const grant = useConsoleGrant();
  // The grant callback changes with the login. Never serve another login's cached directory.
  const cache = directories.get(grant) ?? new Map<string, { at: number; meetings: PastMeeting[] }>();
  directories.set(grant, cache);
  const key = workspaces.map((w) => `${w.id}:${w.slug}`).join(",");
  const cached = (): PastMeeting[] | null => {
    const parts = workspaces.map((w) => {
      const held = cache.get(w.id);
      return within !== undefined && held !== undefined && Date.now() - held.at >= within ? undefined : held?.meetings;
    });
    return parts.every((part) => part !== undefined) ? parts.flatMap((part) => part ?? []) : null;
  };
  const [meetings, setMeetings] = useState<PastMeeting[] | null>(cached);
  // Which list is being asked for again after a failure, so a new list starts clean.
  const [retry, setRetry] = useState({ key: "", n: 0 });

  useEffect(() => {
    let alive = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    if (retry.key !== key) setMeetings(cached());
    const now = Date.now();
    void Promise.all(
      workspaces.map(async (workspace) => {
        const held = cache.get(workspace.id);
        if (held !== undefined && now - held.at < (within ?? PAST_REFRESH_MS)) return held.meetings;
        const workspaceId = workspace.id as Id<"workspaces">;
        const url = folderNotesUrl(MCP_ENDPOINT);
        try {
          const listed = await readNoteDirectory(async (request) => {
            if (url !== null) {
              const gateway = await folderGateway();
              const result = await gateway.folderPageThroughGateway({
                url, ...request, cursor: request.cursor,
                token: async (refresh) => (await grant({ workspaceId }, refresh)).accessToken,
              });
              if (result === null) throw new Error("folder_notes_unavailable");
              if ("page" in result) return result.page;
            }
            return convex.action(api.functions.folderNotes.folderNotes, { workspaceId, ...request });
          }, (path, props) => isPastMeeting(path, props.type));
          const found = meetingsFromNotes(listed.rows, workspace);
          if (listed.complete) cache.set(workspace.id, { at: Date.now(), meetings: found });
          return found;
        } catch {
          // Offline or refused: what was held, never a guess.
          return held?.meetings ?? null;
        }
      }),
    ).then((parts) => {
      if (!alive) return;
      const found = parts.flatMap((part) => part ?? []);
      const failed = parts.includes(null);
      // "No meetings" is said only by a server that answered: a browser lets finished ones go, so the list is all there is.
      setMeetings(failed && found.length === 0 ? null : found);
      if (failed) again = setTimeout(() => setRetry(({ n }) => ({ key, n: n + 1 })), RETRY_MS);
    });
    return () => {
      alive = false;
      clearTimeout(again);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convex, grant, key, within, retry]);

  return meetings;
}
