import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type MeetingsTabComponent = typeof import("./MeetingsTab").MeetingsTab;

/**
 * The aside's Meetings tab.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the tab (its lists, live meters and the
 * pieces of a meeting only it draws) is its own chunk, fetched when the tab
 * first shows. The meeting state the rest of the app reads (`useMeetings`,
 * the controller, the recording bar) stays in the entry. With the flag off it
 * is a plain `require` and the build is what it was. The flag is written
 * inline so Metro folds it (see `../../app/lazyView.tsx`).
 * Projects/app-code-split, S3.
 */
export const MeetingsTab: ComponentType<ComponentProps<MeetingsTabComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./MeetingsTab").then((m) => m.MeetingsTab))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./MeetingsTab").MeetingsTab;
