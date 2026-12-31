import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../app/lazyView";

type Studio = typeof import("./CastStudio").CastStudio;

/** The cast studio, fetched when somebody opens it: it is reached only from the play button on a note that holds a demo, and it is large. */
export const CastStudio: ComponentType<ComponentProps<Studio>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? // It opens over the page, so nothing holds its place in the bar its button stands in.
      lazyView(() => import("./CastStudio").then((m) => m.CastStudio), () => null)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./CastStudio").CastStudio;

/** Asks for it as its button appears, so a press waits for nothing and works if the network has gone since. A miss is tried again on the press. */
export const fetchCastStudio: () => void =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1" ? () => void import("./CastStudio").catch(() => {}) : () => {};
