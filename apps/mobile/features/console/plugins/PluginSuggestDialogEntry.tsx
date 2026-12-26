import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type Props = ComponentProps<typeof import("./PluginSuggestDialog").PluginSuggestDialog>;
export const PluginSuggestDialog: ComponentType<Props> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./PluginSuggestDialog").then((m) => m.PluginSuggestDialog), NoPlaceholder)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./PluginSuggestDialog").PluginSuggestDialog;

function NoPlaceholder() { return null; }
