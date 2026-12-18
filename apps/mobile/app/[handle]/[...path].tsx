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
  useCleanUrls,
} from "../../features/urls/cleanUrls";

/**
 * Website routes at `/@handle/...` (or `/<handle>/...` behind Clean URLs),
 * including the legacy marker `/@seyi/intake` and nested `/@handle/guides/getting-started` pages.
 * This is the public website path or compatibility short link somebody was handed.
 */
export default function NestedWebsiteRoute() {
  const cleanUrls = useCleanUrls();
  const params = useLocalSearchParams<{
    handle?: string | string[];
    path?: string | string[];
  }>();
  const path = params.path;
  const segments = Array.isArray(path)
    ? path
    : path === undefined
      ? []
      : [path];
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
