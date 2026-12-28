import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../app/lazyView";
import { workspaceViewsNow } from "../console/files/workspaceViewsNow";

type Views = typeof import("../console/files/workspaceViews");

/**
 * A meeting's page, the table of every meeting and a phone's page of them.
 *
 * In a split web build they load with the note and folder views (`../console/files/workspaceViews.ts`), which the
 * signed-in shell asks for as it starts: a meeting's page is a note's, and a chunk of its own would move what the two
 * share into the first load. What says a meeting is running (the controller, the recording pill, the row at a note's
 * foot) stays in the entry, so a recording never waits for a download to be seen.
 */
export const MeetingPage: ComponentType<ComponentProps<Views["MeetingPage"]>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../console/files/workspaceViews").then((m) => m.MeetingPage), undefined, () => workspaceViewsNow()?.MeetingPage ?? null)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./page/MeetingPage").MeetingPage;

export const MeetingsTable: ComponentType<ComponentProps<Views["MeetingsTable"]>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../console/files/workspaceViews").then((m) => m.MeetingsTable), undefined, () => workspaceViewsNow()?.MeetingsTable ?? null)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./table/MeetingsTable").MeetingsTable;

export const MeetingsListScreen: ComponentType<ComponentProps<Views["MeetingsListScreen"]>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../console/files/workspaceViews").then((m) => m.MeetingsListScreen), undefined, () => workspaceViewsNow()?.MeetingsListScreen ?? null)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./MeetingsListScreen").MeetingsListScreen;
