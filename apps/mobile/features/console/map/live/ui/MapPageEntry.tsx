import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../../../app/lazyView";

type MapPageComponent = typeof import("./MapPage").MapPage;

/**
 * The live map page, as a note view opens it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the page (its canvas, engine, replay bar,
 * panels and peeks) is its own chunk, fetched the first time the map opens.
 * The small pieces the rest of the console reads (`MapRouteContext`,
 * `announce`, `mapCounts`, `route`) stay where they are. With the flag off it
 * is a plain `require` and the build is what it was. The flag is written
 * inline so Metro folds it (see `../../../../app/lazyView.tsx`).
 * Projects/app-code-split, S3.
 */
export const MapPage: ComponentType<ComponentProps<MapPageComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./mapViews").then((m) => m.MapPage))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./MapPage").MapPage;
