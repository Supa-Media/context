import { useEffect, type ComponentProps, type ComponentType } from "react";
import { lazyView } from "../../app/lazyView";
import { scheduleWorkspacePrefetch } from "../files/prefetchWorkspaceViews";

type Props = ComponentProps<typeof import("./palette").ConsolePalette>;

/**
 * Search in a chunk of its own, fetched when the console is first idle rather
 * than on the press that opens it, and drawn in the frame it is opened in once
 * it is here. Until it arrives, what is typed goes to whatever had focus (the
 * note being written), and a phone's keyboard does not open for a field that
 * is focused after the tap.
 */
export function fetchedOnIdle(load: () => Promise<ComponentType<Props>>): ComponentType<Props> {
  let here: ComponentType<Props> | null = null;
  const fetch = () => load().then((search) => (here = search));
  const Search = lazyView(fetch, NoPlaceholder, () => here);
  return function ConsolePaletteOnIdle(props: Props) {
    useEffect(() => scheduleWorkspacePrefetch(fetch), []);
    return props.paletteOpen ? <Search {...props} /> : null;
  };
}

/** With the code split off, the component itself, as before. The flag is inline (see `../../app/lazyView.tsx`). */
export const ConsolePalette: ComponentType<Props> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? fetchedOnIdle(() => import("./palette").then((m) => m.ConsolePalette))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./palette").ConsolePalette;

function NoPlaceholder() {
  // Keep the console unobstructed while the search chunk loads.
  return null;
}
