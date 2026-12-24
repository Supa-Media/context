import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type ConflictResolverComponent = typeof import("./ConflictResolver").ConflictResolver;

/**
 * The conflict view, as a note view opens it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, it loads with the other folder and note
 * views (`workspaceViews.ts`), the first time one opens, because it draws the
 * web Live Preview editor too. With the flag off it is a plain `require` and
 * the build is what it was. The flag is written inline so Metro folds it (see
 * `../../app/lazyView.tsx`). Projects/app-code-split, S3.
 */
export const ConflictResolver: ComponentType<ComponentProps<ConflictResolverComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./workspaceViews").then((m) => m.ConflictResolver))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./ConflictResolver").ConflictResolver;
