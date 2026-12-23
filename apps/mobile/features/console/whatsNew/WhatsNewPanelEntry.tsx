import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type WhatsNewPanelProps = ComponentProps<typeof import("./WhatsNewPanel").WhatsNewPanel>;

/**
 * The What's new panel, as the console opens it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the panel is its own chunk, fetched the
 * first time a person opens What's new, and nothing is drawn while it loads.
 * With the flag off it is a plain `require`. The flag is written inline so
 * Metro folds it (see `../../app/lazyView.tsx`).
 */
export const WhatsNewPanel: ComponentType<WhatsNewPanelProps> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./WhatsNewPanel").then((m) => m.WhatsNewPanel), NoPlaceholder)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./WhatsNewPanel").WhatsNewPanel;

function NoPlaceholder() {
  return null;
}
