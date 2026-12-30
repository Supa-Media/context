import { useCallback } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { ShareScreen } from "../share/ShareScreen";
import { shortLinkAddress } from "../share/share";
import { WebsitePage } from "./website/WebsitePage";
import { pageFavicon } from "./siteFavicon";
import { useSiteFavicon } from "./useSiteFavicon";
import type { SiteAsk } from "./siteAnswers";
import { useSitePrefetch, useWebsiteAddress } from "./useWebsiteAddress";
import { cleanSitePath, normalizeWorkspaceSlug } from "../urls/cleanUrls";

const HANDLE = /^@[a-z0-9][a-z0-9-]{0,62}$/;

/** Website-first rendering for `/@handle/...` (or `/<handle>/...` behind Clean URLs), with the old short link last. */
export function HandleSite({
  rawHandle,
  segments,
  cleanUrls = false,
}: {
  rawHandle: string | null;
  segments: readonly string[];
  cleanUrls?: boolean;
}) {
  const router = useRouter();
  const validHandle =
    rawHandle !== null && HANDLE.test(rawHandle.toLowerCase())
      ? rawHandle.toLowerCase()
      : null;
  const handle =
    validHandle !== null
      ? validHandle.slice(1)
      : cleanUrls && rawHandle !== null
        ? normalizeWorkspaceSlug(rawHandle)
        : null;
  const routePath = segments.length === 0 ? "/" : `/${segments.join("/")}`;
  const askFor = useCallback(
    (path: string) => handleAsk(handle ?? "", path),
    [handle],
  );
  const view = useWebsiteAddress(
    handle === null ? null : handleAsk(handle, routePath),
    askFor,
  );
  const prefetch = useSitePrefetch(handle, askFor);
  // Worn while the address is a website (or still resolving to one); a legacy
  // short link is a share, not the site, and keeps the Context favicon.
  useSiteFavicon(view?.kind === "legacy_short_link" ? null : handle, pageFavicon(view));

  if (handle === null) return null;
  if (view === undefined) return <View />;
  if (view.kind === "legacy_short_link") {
    return <ShareScreen shortLink={{ handle: view.handle, slug: view.slug }} />;
  }
  const hrefFor = (path: string) =>
    cleanUrls
      ? (cleanSitePath(handle, path) ?? `/${handle}`)
      : `/@${handle}${path === "/" ? "" : path}`;
  return (
    <WebsitePage
      name={view.siteName ?? handle}
      view={view}
      handle={handle}
      navigate={(path) => router.push(hrefFor(path))}
      hrefFor={hrefFor}
      prefetch={prefetch}
      // Server-built; followed as given, and only ever inside this app, so a
      // bad answer cannot send a visitor off-site.
      signIn={(path) => {
        if (isInAppPath(path)) router.push(path);
      }}
    />
  );
}

/**
 * How a page at `routePath` is asked for here, the same for the page open now
 * and for one fetched ahead: a one-segment path may also be an old short link.
 */
function handleAsk(handle: string, routePath: string): SiteAsk {
  const segments = routePath === "/" ? [] : routePath.slice(1).split("/");
  const legacy = segments.length === 1 ? shortLinkAddress(`@${handle}`, segments[0] ?? null) : null;
  return { handle, routePath, ...(legacy === null ? {} : { legacySlug: legacy.slug }) };
}

/** A path within this app: rooted, and not a protocol-relative or backslash escape. */
function isInAppPath(path: string): boolean {
  return path.startsWith("/") && !path.startsWith("//") && !path.includes("\\");
}
