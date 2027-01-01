import { needsGrantLists } from "../../../features/agentSetup/useSetupConnections";
import { useRef } from "react";
import { Slot, useRouter, usePathname } from "expo-router";
import { Avatar } from "../../../features/console/AccountBlock";
import { ConsoleFrame } from "../../../features/console/ConsoleFrame";
import { routeForPath } from "../../../features/console/nav";
import { BrowseScreen } from "../../../features/console/BrowseScreen";
import { useMailAt, useMailRouter } from "../../../features/console/appDoors/mail/workspace";
import { useOrgAt } from "../../../features/console/appDoors/organization/workspace";
import { useLiveConsoleData } from "../../../features/console/useLiveConsoleData";
import { ShareHost } from "../../../features/shareIn/ShareHost";
import { useCleanUrls } from "../../../features/urls/cleanUrls";
/*
  The layout's pieces live in `features/console/`, not beside this file: every
  file under `app/` is a route to Expo Router, so a module placed here would be
  one. The frame itself is `ConsoleFrame`, which the homepage renders too.
*/
import {
  useConsoleParams,
  useContextRouteResolution,
  useQuickNoteAction,
} from "../../../features/console/layout/routeCommands";

/**
 * The console, as an application rather than a page.
 *
 * ## What this used to be
 *
 * A `ScrollView` containing a decorative backdrop containing a 1200px centred
 * wrap, with a "Context.lc / Sign out" header above it and a "Free. You bring
 * the bucket · MIT · self-hostable" footer below. That is landing-page
 * furniture, and wrapping a working tool in it produced exactly what it looks
 * like: a card floating in a marketing page, with the file tree scrolling
 * inside a fixed 432px box inside a document that also scrolled.
 *
 * Now the frame owns the viewport and the regions scroll individually. The
 * wordmark and the footer are gone — a header whose only job is to hold a
 * sign-out button is a header you can delete, and the identity moved to the
 * foot of the rail where every application puts it.
 *
 * The landing page still mounts `ConsoleShell` with its fake window chrome,
 * and should: there the console is a *picture* of the product.
 *
 * ## Why the explorer is mounted here and not in the pane
 *
 * The file tree is a region of the frame, not content inside Browse. Mounting
 * it here is what lets it be a resizable column on a desktop and a drawer on a
 * phone without Browse knowing which. It is passed only for routes that have a
 * tree: Map and Connections are app-level panes spanning every context, and
 * `AppFrame` draws no column and no drawer button when the slot is absent.
 *
 * The layout still owns the Convex subscriptions and the URL-is-the-truth rule
 * for which context you are in — both unchanged.
 */
export default function ConsoleLayout() {
  const { quickParams, openSettingsSection, openSettingsHome, changeUsername, checkoutReturn, connectAgent, mapOpen, trashOpen, meetingsOpen, meetingAt, vaultOpen, mailOpen, orgOpen, texOpen } = useConsoleParams();
  const router = useRouter();
  const pathname = usePathname();
  const mailAt = useMailAt(pathname);
  const orgAt = useOrgAt(pathname);
  const ownAddress = mailAt !== null || orgAt !== null;
  /*
    Clean URLs (SUPA-233): with the flag on, a context segment carries no `@`
    (`/console/lumio/...`). Read without the flag, that segment is the landing
    route, so the URL's context was never selected: the console stayed on the
    default one and a note or settings address under it never opened.
  */
  const cleanUrls = useCleanUrls();
  const route = routeForPath(pathname, { cleanUrls });
  // The audit trail is drawn only in Settings' Activity section, so it is
  // subscribed only while the URL has that section open.
  const data = useLiveConsoleData({
    settingsOpen: openSettingsSection !== null,
    auditOpen: openSettingsSection === "activity",
    sharingOpen: openSettingsSection === "sharing",
    // Browsing a note does not display an account-wide connection list.
    deferConnections: !needsGrantLists(route, openSettingsSection, mapOpen),
    ...(route.kind === "context" ? { openSlug: route.slug } : {}),
  });
  const handledQuickNote = useRef(false);
  const frameRouter = useMailRouter(router, ownAddress && route.kind === "context" ? route.slug : null, data.files?.selectedPath ?? null, cleanUrls);
  /*
    What only a real console address has: which context the URL names, applied,
    and the quick note it may carry. The homepage has neither — its address is
    `/?page=` — so these stay here rather than in the frame they share.
  */
  const cleanQuickNoteHref = useContextRouteResolution({ route, data, router, pathname, cleanUrls });
  useQuickNoteAction({ quickParams, handledQuickNote, data, cleanQuickNoteHref, router });

  return (
    <ConsoleFrame
      data={data}
      route={route}
      router={frameRouter}
      params={{ openSettingsSection, openSettingsHome, changeUsername, checkoutReturn, connectAgent, mapOpen, trashOpen, meetingsOpen, meetingAt, vaultOpen, mailOpen, orgOpen, texOpen, mailAt, orgAt }}
    >
      <Slot />
      <ShareHost data={data} />
      {/*
        Agent Mail, on its own address (`mail/[slug]`). Every chat opened there is a step Back returns from, and a step
        draws its route again; drawn here instead, the page keeps its lists, its scroll and what is half written. The
        Organization app (`org/[slug]`) is kept the same way, with the changes not published yet.
      */}
      {!ownAddress ? null : <BrowseScreen data={data} slug={route.kind === "context" ? route.slug : null} note={null} anchor={null} />}
    </ConsoleFrame>
  );
}

export { Avatar };
