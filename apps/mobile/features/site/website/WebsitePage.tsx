import { useEffect, useMemo, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { SHARE_ROUTE, type ResolvedWebsitePage, type WebsiteNavigationItem } from "@context/shared";
import { Button } from "../../design/components/Button";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { leading, siteType } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { parseNote, noteTitle } from "../../share/markdown";
import { emojiPictures } from "../../share/emojiPictures";
import { publishedImages } from "../../share/publishedImages";
import { NoteBody } from "../../share/NoteBody";
import { pageFavicon } from "../siteFavicon";
import { headLink, pageIcon, touchIconAddress } from "../../app/homeScreen";
import { PLATFORM_ORIGIN, siteHostname } from "../host";
import { ensureSiteSerifLoaded, siteSerif } from "../siteFonts";
import { SiteFrame, useSiteSize } from "./SiteFrame";
import { DesignedSite, designedSiteAvailable } from "./DesignedSite";
import { DesignedSiteWithForms, hasSiteForm } from "./DesignedSiteWithForms";

/**
 * What a visitor sees at a website address, for every answer the server can
 * give: the page, the members gate, or one "Nothing here".
 *
 * `off` is not a resolver answer; it is the host saying this workspace has no
 * site turned on. It draws the same "Nothing here" with no menu and no link
 * home, since there is no home to go to.
 *
 * Nothing here decides who may read what. `authentication_required` carries a
 * sign-in path the server built and validated; it is followed, never
 * assembled. `unavailable` has no reason on purpose, so there is one screen
 * for missing, draft, clashing and refused pages alike.
 */
export type WebsiteView = ResolvedWebsitePage | { kind: "off" };

export function WebsitePage({
  name,
  view,
  menu = [],
  navigate,
  hrefFor = (path) => path,
  prefetch,
  signIn,
  handle,
}: {
  /** The workspace's display name, which is the site's name. */
  name: string;
  view: WebsiteView;
  /**
   * The site's menu for answers that carry none (the gate, "Nothing here"):
   * the last one a page returned. Never shown when the site is off.
   */
  menu?: readonly WebsiteNavigationItem[];
  navigate: (routePath: string) => void;
  /** The address a page of this site has on this host, for a designed page's links. */
  hrefFor?: (routePath: string) => string;
  /** Fetch a page of this site ahead of a click on it. */
  prefetch?: (routePath: string) => void;
  /** Follow the server's sign-in path. */
  signIn: (signInPath: string) => void;
  /** The site's handle, for the footer's "Report" link. */
  handle?: string;
}) {
  useEffect(ensureSiteSerifLoaded, []);
  const title = view.kind === "page" ? view.title : view.kind === "authentication_required" ? "Members only" : "Nothing here";
  useDocumentTitle(view.kind === "page" && view.routePath === "/" ? name : `${title} · ${name}`);

  const icon = pageFavicon(view) ?? pageIcon(view, handle, siteHostname() !== null);
  const route = view.kind === "page" ? view.routePath : null;
  useEffect(() => {
    if (!icon || typeof document === "undefined") return;
    const remove = headLink(document, "apple-touch-icon", icon);
    if (!icon.startsWith("data:") || !route || !handle || location.protocol !== "https:") return remove;
    let active = true;
    let cleanup = remove;
    void touchIconAddress(icon, handle, route).then((href) => {
      if (!active || href === icon) return;
      remove();
      cleanup = headLink(document, "apple-touch-icon", href);
    }).catch(() => {}); // Keep the inline picture when the browser cannot hash it.
    return () => {
      active = false;
      cleanup();
    };
  }, [icon, handle, route]);

  // A site with its own design draws its own frame (`DesignedSite`); on
  // native, where there is no document to draw it in, it has the default look.
  if (view.kind === "page" && view.design !== undefined && designedSiteAvailable) {
    // A page with a Context form on it is handed the collect link's one write; any other never reaches Convex here.
    if (hasSiteForm(view.design)) {
      return <DesignedSiteWithForms view={view} design={view.design} navigate={navigate} hrefFor={hrefFor} prefetch={prefetch} />;
    }
    return <DesignedSite view={view} design={view.design} navigate={navigate} hrefFor={hrefFor} prefetch={prefetch} />;
  }

  const navigation = view.kind === "page" ? view.navigation : view.kind === "off" ? [] : menu;
  const current = view.kind === "page" ? view.routePath : null;
  return (
    <SiteFrame
      name={name}
      navigation={navigation}
      current={current}
      navigate={navigate}
      madeWith={PLATFORM_ORIGIN}
      reportHandle={handle}
    >
      {view.kind === "page" ? (
        <Page
          title={view.title}
          markdown={view.markdown}
          emoji={view.emoji}
          images={view.images}
          home={view.routePath === "/"}
          navigate={navigate}
        />
      ) : view.kind === "authentication_required" ? (
        <Notice title="Members only" line="Sign in to read this page.">
          <Button
            variant="accent"
            label="Sign in with Context"
            onPress={() => signIn(view.signInPath)}
            testID="site-sign-in"
          />
        </Notice>
      ) : (
        <Notice title="Nothing here" line="This page doesn't exist or isn't available.">
          {view.kind === "off" ? null : <HomeLink navigate={navigate} />}
        </Notice>
      )}
    </SiteFrame>
  );
}

/**
 * A link the server pointed at this site: another page, or an unlisted share
 * (`/s/…`, a platform path on every site host). A page is opened in place,
 * like the menu; a share is a different app, so it is a real navigation.
 */
function followSiteLink(href: string, navigate: (routePath: string) => void): void {
  const path = href.split("#")[0]!;
  if (path === SHARE_ROUTE || path.startsWith(`${SHARE_ROUTE}/`)) {
    if (typeof window !== "undefined") window.location.assign(path);
    return;
  }
  try {
    navigate(decodeURIComponent(path));
  } catch {
    // A malformed escape names no page; the link does nothing rather than guess.
  }
}

function Page({
  title,
  markdown,
  emoji,
  images,
  home,
  navigate,
}: {
  title: string;
  markdown: string;
  /** Checked again here: whatever the answer carried, only inline pictures are drawn. */
  emoji: unknown;
  /** The page's pasted pictures, checked the same way. */
  images: unknown;
  home: boolean;
  navigate: (routePath: string) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const size = useSiteSize();
  const { heading, blocks } = useMemo(() => {
    const parsed = parseNote(markdown).blocks;
    // A note that opens with an H1 has chosen its heading, and it is drawn in
    // the title's place; the frontmatter title then only names the tab. A
    // homepage without one draws none — the header already names the site,
    // and "Home" is a label, not copy. Any other page falls back to its title.
    const own = noteTitle(parsed);
    if (own !== null) return { heading: own, blocks: parsed.slice(1) };
    return { heading: home ? null : title, blocks: parsed };
  }, [markdown, title, home]);
  const pictures = useMemo(() => emojiPictures(emoji), [emoji]);
  const pasted = useMemo(() => publishedImages(images), [images]);
  return (
    <View testID="site-page" style={[styles.stack, size === "desktop" && styles.stackDesktop]}>
      {heading === null ? null : (
        <Text variant="body" role="heading" aria-level={1} style={[styles.title, size === "phone" && styles.titlePhone, size === "desktop" && styles.titleDesktop]}>
          {heading}
        </Text>
      )}
      <NoteBody
        blocks={blocks}
        look={size === "desktop" ? "siteWide" : "site"}
        onSiteLink={(href) => followSiteLink(href, navigate)}
        emoji={pictures}
        images={pasted}
      />
    </View>
  );
}

function Notice({ title, line, children }: { title: string; line: string; children?: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.notice} testID="site-notice">
      <Text variant="body" role="heading" aria-level={1} style={[styles.title, styles.centred]}>
        {title}
      </Text>
      <Text variant="body" style={[styles.line, styles.centred]}>
        {line}
      </Text>
      {children}
    </View>
  );
}

function HomeLink({ navigate }: { navigate: (routePath: string) => void }) {
  return <TextLink label="Go to the homepage" onPress={() => navigate("/")} testID="site-home" style={{ fontSize: siteType.body }} />;
}

function useDocumentTitle(title: string) {
  useEffect(() => {
    if (typeof document !== "undefined") document.title = title;
  }, [title]);
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    title: {
      fontFamily: siteSerif,
      fontWeight: "400",
      fontSize: siteType.h1,
      lineHeight: leading(siteType.h1, 1.1),
      letterSpacing: -0.6,
      color: colors.text,
      // Web only: balanced lines, so a title never ends on one stranded word.
      ...({ textWrap: "balance" } as object),
    },
    titlePhone: { fontSize: siteType.h1Phone, lineHeight: leading(siteType.h1Phone, 1.1) },
    titleDesktop: { fontSize: siteType.h1Desktop, lineHeight: leading(siteType.h1Desktop, 1.05), letterSpacing: -1.2 },
    stack: { gap: 24 },
    stackDesktop: { gap: 32 },
    notice: { alignItems: "center", alignSelf: "center", maxWidth: 360, paddingTop: 64, gap: 6 },
    centred: { textAlign: "center" },
    line: { marginTop: 14, fontSize: siteType.body, lineHeight: leading(siteType.body, 1.55), color: colors.text2, marginBottom: 22 },
  });
