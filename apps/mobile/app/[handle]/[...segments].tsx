import { Platform } from "react-native";
import { Redirect, useLocalSearchParams } from "expo-router";
import NotFound from "../+not-found";
import { firstParam } from "../../features/share/share";
import { homeRedirect } from "../../features/home/homeSite";
import { recoveredHref } from "../../features/app/unmatched";
import { HandleSite } from "../../features/site/HandleSite";
import {
  isProtectedTopLevelSegment,
  normalizeWorkspaceSlug,
  usePublicCleanUrls,
} from "../../features/urls/cleanUrls";

/**
 * Website routes at `/@handle/...` (or `/<handle>/...` behind Clean URLs),
 * including the legacy marker `/@seyi/intake` and nested `/@handle/guides/getting-started` pages.
 * This is the public website path or compatibility short link somebody was handed.
 *
 * The catch-all is named `segments`, never `path`: a one-segment address may
 * be a legacy short link, which renders `ShareScreen`, and that screen reads
 * the in-share `?path=` from the same params. Named `path`, the slug itself
 * arrived as the requested note and every bare short link was refused
 * (off-convex bug 1; `__tests__/shortLinkRouteParams.test.ts`).
 */
export default function NestedWebsiteRoute() {
  const cleanUrls = usePublicCleanUrls();
  const params = useLocalSearchParams<{
    handle?: string | string[];
    segments?: string | string[];
  }>();
  const raw = params.segments;
  const segments = Array.isArray(raw)
    ? raw
    : raw === undefined
      ? []
      : [raw];
  const handle = firstParam(params.handle);
  // `/p/@slug/<path>` (a page link Tex texted) and a stray `/note/…` land here, with `p` or `note` as the
  // "handle", before the not-found screen could see them: on a phone this was "That link did not go
  // anywhere", and on the web the homepage's "Nothing here" (Dev2's staffing page, 2026-11-17).
  const recovered = handle === null ? null : recoveredHref([handle, ...segments]);
  if (recovered !== null) return <Redirect href={recovered} />;
  if (
    cleanUrls &&
    handle !== null &&
    !handle.startsWith("@") &&
    !isProtectedTopLevelSegment(handle) &&
    normalizeWorkspaceSlug(handle) !== null
  ) {
    return <HandleSite rawHandle={handle} segments={segments} cleanUrls />;
  }
  if (handle === null || !/^@[a-z0-9][a-z0-9-]{0,62}$/i.test(handle)) {
    // `/pricing` is the homepage on its Pricing page, and a name the site has
    // no page for gets the homepage's own "Nothing here". A malformed
    // handle, and anything off the web, is not found.
    const home = handle === null ? null : homeRedirect([handle, ...segments], Platform.OS === "web");
    return home === null ? <NotFound /> : <Redirect href={home} />;
  }
  return <HandleSite rawHandle={handle} segments={segments} cleanUrls={cleanUrls} />;
}
