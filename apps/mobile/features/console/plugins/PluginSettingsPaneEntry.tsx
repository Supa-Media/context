import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type Props = ComponentProps<typeof import("./PluginSettingsPane").PluginSettingsPane>;

export const PluginSettingsPane: ComponentType<Props> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./PluginSettingsPane").then((m) => m.PluginSettingsPane), NoPlaceholder)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./PluginSettingsPane").PluginSettingsPane;

function NoPlaceholder() { return null; }
