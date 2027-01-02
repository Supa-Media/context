/**
 * What a project's panel is handed to read and change its lifecycle.csv (`PanelSteps.tsx`), for
 * everyone (Dev2, 2026-12-07): the file read and saved as the app saves any note, and the viewer's own
 * names and handle to match an approver by, and the gateway's names with no inbox (SUPA-201,
 * `unreachedSteps.ts`) where the open workspace has a gateway to ask. Undefined with no workspace open.
 */

import type { Id } from "@context/convex/_generated/dataModel";
import { useMemo } from "react";
import { deviceFirst } from "../../../../offline/deviceFirst";
import { useConsoleGrant } from "../../../../agent/useConsoleGrant";
import { useOptionalConsoleData } from "../../../ConsoleDataContext";
import { MCP_ENDPOINT } from "../../../placeholderData";
import { selectedContext } from "../../../types";
import { announceBucketWrite } from "../../bucketWrites";
import { useReadNote } from "../../useReadNote";
import { useWriteNote } from "../../useWriteNote";
import { appReadOrigin, appReadSend } from "./appReadSend";
import { askUnreached } from "./unreachedSteps";
import type { SheetHost } from "@context/sdk/folder";

export function useProjectLifecycleHost(
  workspaceId: string | null | undefined,
  visitor: boolean,
  members: readonly { isMe?: boolean; name?: string; handle?: string }[] | undefined,
): SheetHost | undefined {
  const readNote = useReadNote();
  const writeNote = useWriteNote();
  const data = useOptionalConsoleData();
  const mint = useConsoleGrant();
  const current = data === null ? null : selectedContext(data);
  // Only the session's own workspace is asked (the gateway refuses another), and never in a demo.
  const origin = current === null || data?.demo === true || current.id !== workspaceId ? null : appReadOrigin(MCP_ENDPOINT, current.slug);
  return useMemo(() => {
    if (workspaceId == null) return undefined;
    const id = workspaceId as Id<"workspaces">;
    // A visitor changes nothing; a member answers to their name and their handle.
    const me = visitor ? [] : (members ?? []).filter((member) => member.isMe === true).flatMap((member) => [member.name ?? "", member.handle ?? ""]).filter((word) => word !== "");
    return {
      io: {
        read: (path) => readNote({ workspaceId: id, path }),
        // No etag is a new file: Start lifecycle writes the project's own copy where none was read.
        write: async (path, text, expectedEtag) => {
          const written = await writeNote({ workspaceId: id, path, text, ...(expectedEtag === undefined ? {} : { expectedEtag }) });
          // A device answers from its own list, which has not heard of a new sheet.
          if (deviceFirst()) announceBucketWrite({ workspaceId, path: written.path });
          return written;
        },
      },
      me,
      ...(origin === null
        ? {}
        : {
            noInbox: (path: string) =>
              askUnreached(appReadSend({ origin, workspaceId, token: async (refresh) => (await mint({ workspaceId: id }, refresh)).accessToken }), path),
          }),
    };
  }, [workspaceId, readNote, writeNote, visitor, members, origin, mint]);
}
