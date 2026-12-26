import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type Props = ComponentProps<typeof import("./PluginTextDialog").PluginTextDialog>;
export const PluginTextDialog: ComponentType<Props> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./PluginTextDialog").then((m) => m.PluginTextDialog), NoPlaceholder)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./PluginTextDialog").PluginTextDialog;

function NoPlaceholder() { return null; }
