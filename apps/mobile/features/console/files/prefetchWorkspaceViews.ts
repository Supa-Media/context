// Baseline build for SUPA-272 traces; never merged.
/**
 * Fetch the folder and note views' chunk (`workspaceViews.ts`) while the
 * signed-in shell sits idle, so opening a note doesn't wait on the network.
 * App code split (SUPA-224), S5.
 *
 * Only with `EXPO_PUBLIC_CODE_SPLIT` on, and only on the web. The flag is
 * written inline so Metro folds it (see `../../app/lazyView.tsx`): with it off,
 * `loadWorkspaceViews` is `null`, there is no `import()` in the build, and
 * nothing is fetched.
 *
 * A failed prefetch is dropped quietly. It is a guess, not a load: the real
 * open goes through `lazyView`, which reloads once for a lost chunk and then
 * shows the error state.
 *
 * The chunk lands under `/_expo/`, which `public/sw.js` caches first by its
 * hashed name, so a prefetched chunk can never be a stale one.
 */

import { useEffect } from "react";
import { Platform } from "react-native";
import { whenIdle } from "../../app/whenIdle";

/** The longest the prefetch waits for an idle moment. Later than telemetry's 4 s. */
export const WORKSPACE_PREFETCH_TIMEOUT_MS = 10_000;

export const loadWorkspaceViews: (() => Promise<unknown>) | null =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1" ? () => import("./workspaceViews") : null;

/** Schedule the prefetch and answer the cancel; `null` load means do nothing. */
export function scheduleWorkspacePrefetch(
  load: (() => Promise<unknown>) | null,
  web: boolean = Platform.OS === "web",
): () => void {
  if (load === null || !web) return () => {};
  return whenIdle(() => {
    load().catch(() => {
      // A guess that missed; the real open handles a lost chunk.
    });
  }, WORKSPACE_PREFETCH_TIMEOUT_MS);
}

/** Once signed in, prefetch the views on idle. */
export function usePrefetchWorkspaceViews(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    return scheduleWorkspacePrefetch(loadWorkspaceViews);
  }, [enabled]);
}
