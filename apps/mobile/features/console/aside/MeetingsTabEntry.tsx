import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";
import { workspaceViewsNow } from "../files/workspaceViewsNow";

type MeetingsTabComponent = typeof import("../../meetings/eitherViews").MeetingsTab;

/**
 * The aside's Meetings tab.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the tab (its lists and the card of the
 * meeting recording now) loads with the note and folder views, beside the
 * meeting's page it shares pieces with (`../../meetings/MeetingViewsEntry.tsx`).
 * The meeting state the rest of the app reads (`useMeetings`, the controller,
 * the recording pill) stays in the entry. With the flag off it
 * is a plain `require` and the build is what it was. The flag is written
 * inline so Metro folds it (see `../../app/lazyView.tsx`).
 * Projects/app-code-split, S3.
 */
export const MeetingsTab: ComponentType<ComponentProps<MeetingsTabComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../files/workspaceViews").then((m) => m.MeetingsTab), undefined, () => workspaceViewsNow()?.MeetingsTab ?? null)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("../../meetings/eitherViews").MeetingsTab;
