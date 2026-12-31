import type { Dispatch, SetStateAction } from "react";
import { capabilitiesForRole } from "../capabilities";
import { recipientGroups } from "../groups/groups";
import { removalHandler } from "../files/access";
import { ExplorerDialogs, type Dialog } from "../files/Explorer";
import { audienceContextOf } from "../privacy/audience";
import { atName } from "../format";
import { NEW_WORKSPACE_ROUTE } from "../../workspace/create";
import type { ConsoleContext, ConsoleData } from "../types";
import type { ConsoleRouter } from "./types";
import type { ConsoleAside } from "./useConsoleAside";

/**
 * The dialogs the toolbar's `+` and the top bar's Share raise.
 *
 * A function returning the element rather than a component, so the tree the
 * console layout renders is exactly the one it rendered when this was inline:
 * no extra fibre in `AppFrame`'s slots, nothing a render test can find twice.
 */
export function consoleBarDialogs({
  data,
  barDialog,
  setBarDialog,
  startMeeting,
  resumeRow,
  current,
  insideContext,
  router,
}: {
  data: ConsoleData;
  barDialog: Dialog;
  setBarDialog: Dispatch<SetStateAction<Dialog>>;
  startMeeting: ConsoleAside["startMeeting"];
  resumeRow: ConsoleAside["resumeRow"];
  current: ConsoleContext | null;
  insideContext: boolean;
  router: ConsoleRouter;
}) {
  /* The toolbar's `+`. `Explorer` renders its own copy for the tree's. */
  return (
    <ExplorerDialogs
      files={data.files}
      dialog={barDialog}
      onClose={() => setBarDialog(null)}
      // Move's sheet names the top of the workspace as the folder page's does.
      places={{
        rootLabel: current?.displayName ?? atName(current?.slug ?? "your context"),
        personal: current?.kind === "personal",
        onStartBusiness: () => router.push(NEW_WORKSPACE_ROUTE),
      }}
      /*
        The rows of the phone's create sheet that are not files. The same
        handlers the Meetings panel's New meeting and Resume get — see
        `CreatePrompt`.
      */
      create={{ onNewMeeting: startMeeting, resume: resumeRow }}
      access={{
        members: data.members?.members ?? [],
        ...(data.files.macSharing === undefined ? {} : { groups: recipientGroups(data.groups) }),
        /*
          Named audiences, from the one derivation every surface uses. The
          share sheet says "Everyone in @supa" rather than "Workspace",
          which is a set the reader can check. See `privacy/audience.ts`.
        */
        audience: audienceContextOf(
          current?.slug,
          current?.kind,
          capabilitiesForRole(current?.role).isOwner,
          // The pinned workspace, whose dialog offers All Context users beside Members.
          current?.offersAllContextUsers === true,
        ),
        removalRouteFor: (path, kind) =>
          removalHandler({
            path,
            kind,
            setPrivate: (target, targetKind) =>
              data.files.setVisibility(target, targetKind, "private"),
            removeMember: data.members?.actions?.remove,
            openGroups:
              current?.role !== "owner" || data.demo || !insideContext
                ? undefined
                : () => {
                    setBarDialog(null);
                    router.setParams({ settings: "groups" });
                  },
          }),
      }}
    />
  );
}
