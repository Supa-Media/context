import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type ConsolePaletteProps = ComponentProps<typeof import("./palette").ConsolePalette>;

/** Fetch search UI when the palette is opened. */
export const ConsolePalette: ComponentType<ConsolePaletteProps> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./palette").then((m) => m.ConsolePalette), NoPlaceholder)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./palette").ConsolePalette;

function NoPlaceholder() {
  // Keep the closed console unobstructed while the search chunk loads.
  return null;
}
