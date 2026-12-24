import { Suspense, lazy, type ComponentType } from "react";
import { View } from "react-native";
import { loadChunk } from "./lazyChunk";

/**
 * A component whose code arrives in its own chunk, behind `EXPO_PUBLIC_CODE_SPLIT`.
 *
 * Each call site picks between this and a plain `require()` with the flag
 * written out in full, for example:
 *
 *   export const Pane: typeof import("./PaneImpl").Pane =
 *     process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
 *       ? lazyView(() => import("./PaneImpl").then((m) => m.Pane))
 *       : require("./PaneImpl").Pane;
 *
 * The flag has to be inline. Expo inlines `EXPO_PUBLIC_*` at export time and
 * Metro folds the constant before it collects dependencies, so the branch not
 * taken drops out of the bundle: with the flag off, the build is the same
 * single entry it was; with it on, the `require` is gone and the module only
 * lives in its chunk. A flag read through an imported constant would keep both.
 *
 * While the chunk loads, the placeholder is an empty view that fills the space
 * the component will take and draws nothing, so the parent's own surface shows
 * through in both themes, and nothing jumps when the component arrives. A lost
 * chunk reloads the page once, then throws to the error boundary (`lazyChunk.ts`).
 */
export function lazyView<P extends object>(
  load: () => Promise<ComponentType<P>>,
  Placeholder: ComponentType<P> = FillPlaceholder,
): ComponentType<P> {
  const Lazy = lazy(() => loadChunk(load).then((component) => ({ default: component })));
  function LazyView(props: P) {
    return (
      <Suspense fallback={<Placeholder {...props} />}>
        <Lazy {...props} />
      </Suspense>
    );
  }
  return LazyView;
}

function FillPlaceholder() {
  return <View style={{ flex: 1, alignSelf: "stretch" }} testID="lazy-view-placeholder" />;
}
