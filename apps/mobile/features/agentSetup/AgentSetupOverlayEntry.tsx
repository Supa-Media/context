import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../app/lazyView";

type AgentSetupOverlayProps = ComponentProps<typeof import("./AgentSetupOverlay").AgentSetupOverlay>;

/**
 * The guided Claude and ChatGPT setup, as the console opens it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the guide is its own chunk, fetched the
 * first time a person opens it, and nothing is drawn while it loads. It needs
 * the network anyway: it watches the workspace's live connections. With the
 * flag off it is a plain `require`. The flag is written inline so Metro folds
 * it (see `../app/lazyView.tsx`).
 */
export const AgentSetupOverlay: ComponentType<AgentSetupOverlayProps> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./AgentSetupOverlay").then((m) => m.AgentSetupOverlay), NoPlaceholder)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./AgentSetupOverlay").AgentSetupOverlay;

function NoPlaceholder() {
  return null;
}
