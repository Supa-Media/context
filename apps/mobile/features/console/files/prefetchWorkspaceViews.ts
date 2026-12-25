/**
 * Fetch the folder and note views' chunk (`workspaceViews.ts`) early, so
 * opening a note or a folder page doesn't wait on the network.
 * App code split (SUPA-224), S5; started at boot for Instant pages (SUPA-272).
 *
 * Only with `EXPO_PUBLIC_CODE_SPLIT` on, and only on the web. The flag is
 * written inline so Metro folds it (see `../../app/lazyView.tsx`): with it off,
 * `loadWorkspaceViews` is `null`, there is no `import()` in the build, and
 * nothing is fetched.
 *
 * When: with the `app.instant-pages` flag on (the default), the download
 * starts the moment the signed-in shell mounts, beside the sign-in refresh,
 * instead of after it. A deep link to a note or a project page used to wait
 * for the entry, then sign-in, then the page to render, and only then asked
 * for this chunk (about 633 KB gz); now the chunk travels while sign-in does.
 * With the flag off (the console's rollback switch) it waits for sign-in and
 * an idle moment, as before.
 *
 * A failed prefetch is dropped quietly. It is a guess, not a load: the real
 * open goes through `lazyView`, which reloads once for a lost chunk and then
 * shows the error state. A second call of the same `import()` reuses the
 * module the first one fetched, so the open never downloads it twice.
 *
 * The chunk lands under `/_expo/`, which `public/sw.js` caches first by its
 * hashed name, so a prefetched chunk can never be a stale one.
 */

import { useEffect } from "react";
import { Platform } from "react-native";
import { whenIdle } from "../../app/whenIdle";
import { useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { FLAGS } from "@context/shared/src/flags.cjs";
import { drawArrivedViewsAtOnce, NO_EMPTY_FRAME_FLAG, workspaceViewsArrived } from "./workspaceViewsNow";

/** The longest the idle prefetch waits for an idle moment. Later than telemetry's 4 s. */
export const WORKSPACE_PREFETCH_TIMEOUT_MS = 10_000;

export const loadWorkspaceViews: (() => Promise<unknown>) | null =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1" ? () => import("./workspaceViews").then(workspaceViewsArrived) : null;

/** The rollback switch for starting the download at boot (SUPA-272). */
export const INSTANT_PAGES_FLAG = "app.instant-pages";

function quietly(load: () => Promise<unknown>): void {
  load().catch(() => {
    // A guess that missed; the real open handles a lost chunk.
  });
}

/** Schedule the prefetch and answer the cancel; `null` load means do nothing. */
export function scheduleWorkspacePrefetch(
  load: (() => Promise<unknown>) | null,
  web: boolean = Platform.OS === "web",
  now = false,
): () => void {
  if (load === null || !web) return () => {};
  if (now) {
    quietly(load);
    return () => {};
  }
  return whenIdle(() => quietly(load), WORKSPACE_PREFETCH_TIMEOUT_MS);
}

/**
 * Whether `app.instant-pages` is on: its code default until the signed-in
 * person's flags answer, then that answer (a console row set to `off` wins).
 * The flags query waits for sign-in, so nothing is subscribed while the stored
 * token is still being restored (the `(app)` gate's rule).
 */
export function useInstantPages(authed: boolean): boolean {
  const flags = useQuery(api.functions.featureFlags.myFlags, authed ? {} : "skip");
  if (!authed || flags === undefined) return FLAGS[INSTANT_PAGES_FLAG]?.defaultOn === true;
  return flags.includes(INSTANT_PAGES_FLAG);
}

/**
 * Prefetch the views: at once when `app.instant-pages` is on (it is on before
 * the flags' first answer, as `defaultOn` says), else on idle once signed in.
 */
export function usePrefetchWorkspaceViews(authed: boolean): void {
  const atBoot = useInstantPages(authed);
  const enabled = atBoot || authed;
  const flags = useQuery(api.functions.featureFlags.myFlags, authed ? {} : "skip");
  const noEmptyFrame = authed && flags?.includes(NO_EMPTY_FRAME_FLAG) === true;
  useEffect(() => drawArrivedViewsAtOnce(noEmptyFrame), [noEmptyFrame]);
  useEffect(() => {
    if (!enabled) return;
    return scheduleWorkspacePrefetch(loadWorkspaceViews, undefined, atBoot);
  }, [enabled, atBoot]);
}
