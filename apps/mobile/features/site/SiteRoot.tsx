import { useCallback, useEffect, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { CenteredScroll } from "../design/components/CenteredScroll";
import { Text } from "../design/components/Text";
import { fonts, pointerType as t } from "../design/tokens";
import { useThemedStyles, type Colors } from "../design/theme";
import { ShareScreen } from "../share/ShareScreen";
import { PLATFORM_ORIGIN, siteRoutePathFrom } from "./host";
import { WebsitePage } from "./website/WebsitePage";
import { useSiteFavicon } from "./useSiteFavicon";
import { useSitePrefetch, useWebsiteAddress } from "./useWebsiteAddress";

interface Location {
  pathname: string;
  path: string | null;
}

function readLocation(): Location {
  const path = new URLSearchParams(window.location.search).get("path");
  return { pathname: window.location.pathname, path };
}

/**
 * A customer's domain: one workspace's published links, and nothing else.
 *
 * Mounted **instead of** the route tree when the page is served at a host that
 * is not ours (`app/_layout.tsx`), so no console, sign-in or settings screen
 * can render on somebody else's origin — not by a typed URL and not by a
 * client-side navigation. It keeps its own location: website files resolve
 * first at `/` and nested paths, while an existing one-segment named share is
 * the compatibility fallback. Following a link inside that legacy share
 * pushes `?path=` onto the same address.
 *
 * Which workspace comes from the control plane, asked with the hostname the
 * browser is showing. The server makes the precedence decision and re-checks
 * the same share authorization when it chooses the legacy path.
 */
export function SiteRoot({ hostname }: { hostname: string }) {
  const styles = useThemedStyles(makeStyles);
  const answer = useQuery(api.functions.customDomains.resolveHost, {
    hostname,
  });
  // A root domain's `www.` serves nothing: the router already redirects it,
  // and if the app is reached here anyway it goes to the root the same way,
  // and only ever to its own root.
  const redirect =
    answer !== undefined && answer !== null && "redirect" in answer && hostname === `www.${answer.redirect}`
      ? answer.redirect
      : null;
  const binding = answer === undefined ? undefined : answer === null || "redirect" in answer ? null : answer;
  useEffect(() => {
    if (redirect !== null) window.location.replace(`https://${redirect}${window.location.pathname}${window.location.search}`);
  }, [redirect]);
  const [location, setLocation] = useState<Location>(readLocation);

  useEffect(() => {
    const onPop = () => setLocation(readLocation());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((href: string) => {
    window.history.pushState(null, "", href);
    setLocation(readLocation());
    window.scrollTo?.(0, 0);
  }, []);

  const routePath = siteRoutePathFrom(location.pathname);
  const boundHandle = binding === undefined || binding === null ? null : binding.handle;
  const homeSlug = binding === undefined || binding === null ? null : binding.homeSlug;
  // The only old short link on a domain is the one its owner chose for `/`.
  const askFor = useCallback(
    (path: string) => ({
      handle: boundHandle ?? "",
      routePath: path,
      ...(path === "/" && homeSlug !== null ? { legacySlug: homeSlug } : {}),
    }),
    [boundHandle, homeSlug],
  );
  const view = useWebsiteAddress(
    boundHandle === null || routePath === null ? null : askFor(routePath),
    askFor,
  );
  const prefetch = useSitePrefetch(boundHandle, askFor);
  // The domain is the site's, so it wears the site's icon — the same rule as
  // `HandleSite`, including the legacy share keeping the Context favicon.
  useSiteFavicon(
    binding === undefined || binding === null || view?.kind === "legacy_short_link"
      ? null
      : binding.handle,
  );

  if (binding === undefined) return <View style={styles.ground} />;

  if (binding === null || routePath === null) {
    return (
      <Message
        title="Nothing here"
        body="This page doesn't exist, or is no longer shared."
      />
    );
  }

  if (view === undefined) return <View style={styles.ground} />;

  if (view.kind !== "legacy_short_link") {
    return (
      <WebsitePage
        name={view.siteName ?? binding.handle}
        view={view}
        handle={binding.handle}
        navigate={navigate}
        prefetch={prefetch}
        signIn={(path) => void Linking.openURL(`${PLATFORM_ORIGIN}${path}`)}
      />
    );
  }

  return (
    <ShareScreen
      // A fresh screen per address, so one link's state never shows under another's.
      key={`${view.slug}?${location.path ?? ""}`}
      shortLink={{ handle: view.handle, slug: view.slug }}
      site={{
        path: location.path,
        entry: routePath,
        navigate,
        signIn: (path) => {
          const query =
            path === undefined ? "" : `?path=${encodeURIComponent(path)}`;
          void Linking.openURL(
            `${PLATFORM_ORIGIN}/@${view.handle}/${view.slug}${query}`,
          );
        },
      }}
    />
  );
}

function Message({ title, body }: { title: string; body?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.ground} testID="site-message">
      <CenteredScroll>
        <View style={styles.column}>
          <Text role="heading" aria-level={1} style={styles.title}>
            {title}
          </Text>
          {body !== undefined ? (
            <Text variant="paneSub" style={styles.body}>
              {body}
            </Text>
          ) : null}
        </View>
      </CenteredScroll>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground },
    // A reading page: the serif reading face, no card, no halo, no capitals.
    column: { alignSelf: "center", maxWidth: 600, paddingHorizontal: 24, paddingVertical: 48, width: "100%" },
    title: { fontFamily: fonts.reading, fontSize: t.title, fontWeight: "600", color: colors.text },
    body: { marginTop: 8 },
  });
