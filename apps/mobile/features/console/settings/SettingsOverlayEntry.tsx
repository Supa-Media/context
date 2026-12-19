import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type SettingsOverlayComponent = typeof import("./SettingsOverlay").SettingsOverlay;
type Props = ComponentProps<SettingsOverlayComponent>;

/**
 * Settings, as the console's sheets open it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the overlay and every panel under it
 * (storage, plugins, Google, domains, privacy, premium, the organization
 * chart's seat settings) is its own chunk, fetched the first time a person
 * opens Settings, so a first load that never does doesn't carry it. With the
 * flag off it is a plain `require` and the build is what it was. The flag is
 * written inline so Metro folds it (see `../../app/lazyView.tsx`).
 *
 * While the chunk loads it draws nothing, so nothing flashes over the console.
 * Projects/app-code-split, S3.
 */
export const SettingsOverlay: ComponentType<Props> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./SettingsOverlay").then((m) => m.SettingsOverlay), SettingsPlaceholder)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./SettingsOverlay").SettingsOverlay;

function SettingsPlaceholder(_props: Props) {
  return null;
}
