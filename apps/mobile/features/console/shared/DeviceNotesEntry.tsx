import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type Props = ComponentProps<typeof import("./DeviceNotes").DeviceNotes>;

// Only the computers destination needs the runner client and its editor.
export const DeviceNotes: ComponentType<Props> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./deviceWorkspace").then((m) => m.DeviceNotes))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./DeviceNotes").DeviceNotes;
