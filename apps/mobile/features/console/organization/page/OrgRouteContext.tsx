import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import { useCleanUrls } from "../../../urls/cleanUrls";
import type { ConsoleRouter } from "../../layout/types";
import { browseHref, noteHref } from "../../nav";
import { orgDraft } from "../app/draft";
import { ORG_HOME, orgHref, type OrgAddress } from "../app/orgAddress";

/**
 * Whether a console URL asks for the org chart the way it did until the Organization app had an address of its own:
 * `?org=1`. Such a link opens `/org/<workspace>` (`organization/app/orgAddress.ts`). Anything but `1` is closed.
 */
export function orgFromQuery(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "1";
}

/** The Organization app's address, as the console's pieces use it. */
export interface OrgRoute {
  open: boolean;
  /** The workspace whose organization this is. */
  workspaceId: string;
  /** Its name, which the gateway's `/@<slug>/files/project-authority` is addressed by. */
  slug?: string;
  /** The signed-in person's role there; an owner's seat changes also tidy the owner's grants. */
  role?: string;
  /** What the address asks the app to show; absent where it has no address (a fixture). */
  address?: OrgAddress;
  /** Move the address: a step Back returns from, or `replace` for one nobody took. */
  go?(to: OrgAddress, how: "push" | "replace"): void;
  openOrg(): void;
  closeOrg(): void;
  /** The rail's button: open when closed, closed when open. */
  toggle(): void;
}

/** The app's own address, so opening it leaves the map, Mail, the trash and Settings; closing goes back to the console on `behind`. */
export function routeOrg(
  router: Pick<ConsoleRouter, "push" | "replace">,
  open: boolean,
  workspaceId: string,
  slug: string,
  { role, address = ORG_HOME, behind = null, cleanUrls = false }: { role?: string; address?: OrgAddress; behind?: string | null; cleanUrls?: boolean } = {},
): OrgRoute {
  const go = (to: OrgAddress, how: "push" | "replace") => router[how](orgHref(slug, to));
  const openOrg = () => go(ORG_HOME, "push");
  const closeOrg = () => router.push(behind === null ? browseHref(slug, { cleanUrls }) : noteHref(slug, behind, undefined, { cleanUrls }));
  return {
    open,
    workspaceId,
    slug,
    ...(role === undefined ? {} : { role }),
    address,
    go,
    openOrg,
    closeOrg,
    toggle: () => (open ? closeOrg() : openOrg()),
  };
}

/**
 * Handed down from the console layout, for the map's reason (`MapRouteContext`): the button is on the right rail,
 * the page in the document slot. Absent outside the console layout (the homepage, the demo, a visitor), and then no
 * button is drawn and no page can open.
 */
const OrgRouteContext = createContext<OrgRoute | undefined>(undefined);

export const OrgRouteProvider = OrgRouteContext.Provider;

export function useOrgRoute(): OrgRoute | undefined {
  return useContext(OrgRouteContext);
}

/** The route the layout provides; choosing another note or folder leaves the app, as it leaves Agent Mail. */
export function useConsoleOrgRoute(
  router: ConsoleRouter,
  /** What an org address asks for; null on any other page. `true` for the address the page had before. */
  asked: OrgAddress | true | null,
  {
    available,
    workspaceId,
    selectedPath,
    slug,
    role,
  }: { available: boolean; workspaceId: string | null; selectedPath: string | null; slug?: string; role?: string },
): OrgRoute | undefined {
  const cleanUrls = useCleanUrls();
  const open = asked !== null;
  const address = asked === null || asked === true ? undefined : asked;
  // The params are a new object on every render; what they say is what the page is remade for.
  const said = JSON.stringify(address ?? null);
  const route = useMemo(
    () => (available && workspaceId !== null && slug !== undefined ? routeOrg(router, open, workspaceId, slug, { role, address, behind: selectedPath, cleanUrls }) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `said` is `address`.
    [available, router, open, said, workspaceId, slug, role, selectedPath, cleanUrls],
  );
  const old = asked === true ? route?.go : undefined;
  useEffect(() => void old?.(ORG_HOME, "replace"), [old]);
  const last = useRef(selectedPath);
  const close = route?.closeOrg;
  useEffect(() => {
    const was = last.current;
    const changed = was !== selectedPath;
    last.current = selectedPath;
    if (!changed || !open || selectedPath === null) return;
    // The note behind the app went along with a folder that Publish moved: nobody chose another, so the app stays.
    const moves = workspaceId === null ? [] : orgDraft(workspaceId).moves;
    if (was !== null && moves.reduce((at, { from, to }) => (at.startsWith(`${from}/`) ? to + at.slice(from.length) : at), was) === selectedPath) return;
    close?.();
  }, [selectedPath, open, close, workspaceId]);
  return route;
}
