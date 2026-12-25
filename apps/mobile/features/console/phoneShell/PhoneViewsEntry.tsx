import { useState, type ComponentProps, type ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type Views = typeof import("./phoneViews");
type View<K extends keyof Views> = ComponentType<ComponentProps<Views[K]>>;

/** The chunk, once it has arrived. */
let arrived: Views | null = null;

const NoPlaceholder = () => null;

/**
 * One of the views, out of the chunk the Files drawer brings with it. React holds a lazy component's first drawing back
 * for 300 ms even when its code is already here, which blinked the first time You or a note's ••• was opened. So a view
 * that mounts after the chunk arrived is drawn as it is, and only one that mounts before goes through `lazyView`.
 */
function fromViews<P extends object>(load: () => Promise<Views>, pick: (views: Views) => ComponentType<P>, Placeholder?: ComponentType<P>): ComponentType<P> {
  const Lazy = lazyView<P>(async () => {
    arrived = await load();
    return pick(arrived);
  }, Placeholder);
  return function PhoneView(props: P) {
    const [Here] = useState<ComponentType<P>>(() => (arrived === null ? Lazy : pick(arrived)));
    return <Here {...props} />;
  };
}

// The flag is written out each time so that Metro folds it (`../../app/lazyView.tsx`).
/* eslint-disable @typescript-eslint/no-require-imports */

/** The Files drawer. */
export const PhoneFiles: View<"PhoneFiles"> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1" ? fromViews(() => import("./phoneViews"), (m) => m.PhoneFiles) : require("./PhoneFiles").PhoneFiles;

/** The You page. */
export const PhoneYou: View<"PhoneYou"> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1" ? fromViews(() => import("./phoneViews"), (m) => m.PhoneYou) : require("./PhoneYou").PhoneYou;

/** What ••• opens over a note. */
export const PhoneNoteMenu: View<"PhoneNoteMenu"> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1" ? fromViews(() => import("./phoneViews"), (m) => m.PhoneNoteMenu, NoPlaceholder) : require("./PhoneNoteMenu").PhoneNoteMenu;

/** What is under a folder's title. */
export const PhoneFolderHead: View<"PhoneFolderHead"> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1" ? fromViews(() => import("./phoneViews"), (m) => m.PhoneFolderHead, NoPlaceholder) : require("../home/PhoneFolderHead").PhoneFolderHead;

/** The folder's New folder and ••• on the title's row. */
export const PhoneFolderButtons: View<"PhoneFolderButtons"> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1" ? fromViews(() => import("./phoneViews"), (m) => m.PhoneFolderButtons, NoPlaceholder) : require("../home/PhoneFolderHead").PhoneFolderButtons;
