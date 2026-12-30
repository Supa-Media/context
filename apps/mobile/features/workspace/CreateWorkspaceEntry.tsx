import type { ComponentType } from "react";
import { lazyView } from "../app/lazyView";

/**
 * The new workspace pages, as `app/(app)/workspace/new.tsx` reaches them.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on they are their own chunk, fetched when somebody starts a workspace: nobody
 * launches the app there, and making one needs the network anyway. With the flag off it is a plain `require` and the
 * build is what it was. The flag is written inline so Metro folds it (see `../app/lazyView.tsx`).
 */
export const CreateWorkspaceScreen: ComponentType =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./CreateWorkspaceScreen").then((m) => m.CreateWorkspaceScreen))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./CreateWorkspaceScreen").CreateWorkspaceScreen;
