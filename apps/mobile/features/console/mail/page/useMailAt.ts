/** The console's side of Agent Mail's address: what it asks for, and how the console's other pages leave it. */

import { useMemo } from "react";
import { useOptionalGlobalSearchParams } from "../../../app/useOptionalLocalSearchParams";
import { useFocusedRoute } from "../../../app/useFocusedRoute";
import type { ConsoleRouter } from "../../layout/types";
import { browseHref, noteHref } from "../../nav";
import { mailAddressFrom, mailParamsAt, mailSlugFrom, type MailAddress } from "./mailAddress";

/** What the address asks Agent Mail to show, or null on any other page. */
export function useMailAt(pathname: string): MailAddress | null {
  const params = useOptionalGlobalSearchParams<Record<string, string | string[]>>();
  const focused = useFocusedRoute();
  return mailSlugFrom(pathname) === null ? null : mailAddressFrom(mailParamsAt(pathname, params, focused()));
}

/** Pages the console draws where a note would be. Each is a word in the note's own address, so mail's is left for it. */
const PAGES = ["map", "trash", "org", "meeting"] as const;

/** The console's router. From an address of Agent Mail's or the Organization app's, opening the map, the trash or the org chart goes back to the console first. */
export function useMailRouter(router: ConsoleRouter, slug: string | null, behind: string | null, cleanUrls: boolean): ConsoleRouter {
  return useMemo(() => {
    if (slug === null) return router;
    return {
      ...router,
      setParams: (params: Record<string, unknown>) => {
        const page = PAGES.find((each) => typeof params[each] === "string");
        if (page === undefined) return router.setParams(params as never);
        const href = behind === null ? browseHref(slug, { cleanUrls }) : noteHref(slug, behind, undefined, { cleanUrls });
        router.push(`${href}${href.includes("?") ? "&" : "?"}${page}=${encodeURIComponent(String(params[page]))}` as never);
      },
    } as ConsoleRouter;
  }, [router, slug, behind, cleanUrls]);
}
