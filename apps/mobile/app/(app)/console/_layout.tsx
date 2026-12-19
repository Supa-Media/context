import { useEffect, useRef } from "react";
import { loggedRouter, navLog } from "../../../features/urls/navLog";
import { Slot, useRouter, usePathname, useNavigationContainerRef } from "expo-router";
import { Avatar } from "../../../features/console/AccountBlock";
import { ConsoleFrame } from "../../../features/console/ConsoleFrame";
import { routeForPath } from "../../../features/console/nav";
import { useLiveConsoleData } from "../../../features/console/useLiveConsoleData";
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
  const { quickParams, openSettingsSection, openSettingsHome, changeUsername, checkoutReturn, connectAgent, mapOpen, trashOpen, meetingsOpen, vaultOpen, mailOpen, orgOpen, texOpen } = useConsoleParams();
  // The audit trail is drawn only in Settings' Activity section, so it is
  // subscribed only while the URL has that section open.
  const data = useLiveConsoleData({ auditOpen: openSettingsSection === "activity" });
  const router = loggedRouter(useRouter(), "L");
  const pathname = usePathname();
  /*
    Clean URLs (SUPA-233): with the flag on, a context segment carries no `@`
    (`/console/lumio/...`). Read without the flag, that segment is the landing
    route, so the URL's context was never selected: the console stayed on the
    default one and a note or settings address under it never opened.
  */
  const cleanUrls = useCleanUrls();
  const route = routeForPath(pathname, { cleanUrls });
  const handledQuickNote = useRef(false);
  const navRef = useNavigationContainerRef();
  useEffect(() => {
    type St = { index?: number; routes?: Array<{ name: string; key?: string; params?: unknown; state?: St }> };
    const focused = (st: St | undefined): string[] => {
      const out: string[] = [];
      let cur = st;
      for (let depth = 0; cur?.routes && depth < 6; depth++) {
        const r = cur.routes[cur.index ?? cur.routes.length - 1];
        if (r === undefined) break;
        out.push(`${r.name}#${cur.routes.length}${r.params ? JSON.stringify(r.params) : ""}`);
        cur = r.state;
      }
      return out;
    };
    const short = (k: unknown) => (typeof k === "string" ? k.slice(0, 34) : k);
    const ref = navRef as unknown as { addListener: (e: string, cb: (ev: { data?: Record<string, unknown> }) => void) => () => void };
    const offA = ref.addListener("__unsafe_action__", (ev) => {
      const a = (ev.data?.action ?? {}) as { type?: string; payload?: unknown; source?: string; target?: string };
      navLog("N.act", { t: a.type, p: a.payload, src: short(a.source), tgt: short(a.target), noop: ev.data?.noop });
    });
    const offS = ref.addListener("state", (ev) => navLog("N.st", focused(ev.data?.state as St).slice(1).join(" > ")));
    return () => { offA(); offS(); };
  }, [navRef]);
  useEffect(() => { navLog("L.route", { p: pathname, r: route, s: openSettingsSection, ld: data.loading, sel: data.selectedContextId, n: data.contexts?.length }); }, [pathname, route.kind, (route as { slug?: string }).slug, (route as { view?: string }).view, openSettingsSection, data.loading, data.selectedContextId, data.contexts?.length]);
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
      router={router}
      params={{ openSettingsSection, openSettingsHome, changeUsername, checkoutReturn, connectAgent, mapOpen, trashOpen, meetingsOpen, vaultOpen, mailOpen, orgOpen, texOpen }}
    >
      <Slot />
    </ConsoleFrame>
  );
}

export { Avatar };
