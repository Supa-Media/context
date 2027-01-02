import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import type { ConsoleRouter } from "../../layout/types";
import { useCleanUrls } from "../../../urls/cleanUrls";
import { browseHref, noteHref } from "../../nav";
import { MAIL_HOME, mailHref, type MailAddress } from "./mailAddress";
import type { MailPageFixtureProps } from "./MailPage";
import { openWhenHere, stopWaitingForMail } from "./openWhenHere";
import { pageReturnFor, type PageReturn } from "../../pageReturnMemory";
import { visibilityTierForRole } from "../../visibility";
import { useFlagWhereConnected } from "../../../flags/useFlag";
import type { CacheScope } from "../../../offline/keys";

/**
 * Whether a console URL asks for the Mail page the way it did until it had an address of its own: `?mail=1`. Such a
 * link opens `/mail/<workspace>` (`mailAddress.ts`). Anything but `1` is closed.
 *
 * The owner, 2026-11-25: "a mail icon underneath the map that opens up in a
 * full page view - and it can show special views for mail to bots, mail to
 * areas, and other regular notes" (boards approved the same night).
 */
export function mailFromQuery(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "1";
}

/** The Mail page's address, as the console's pieces use it. */
export interface MailRoute {
  open: boolean;
  /** The workspace whose mail this is. */
  workspaceId: string;
  /** Its name, which the gateway's `/@<slug>/files/comments` is addressed by; absent until it is known. */
  slug?: string;
  /** The reader's own `@handle`, whose own messages are never new to them; absent until it is known. */
  me?: string;
  /** What the address asks the page to show; absent where the page has no address (a fixture). */
  address?: MailAddress;
  /** Move the address: a step Back returns from, or `replace` for one nobody took. */
  go?(to: MailAddress, how: "push" | "replace"): void;
  /** The e2e fixture's notes and comments door, passed on to the page (`MailPageFixture.tsx`); absent everywhere else. */
  fixture?: MailPageFixtureProps;
  openMail(): void;
  /** Open Agent Mail on one conversation, the note at `path` (a bot panel's "Open your mail with …"). */
  openThread(path: string): void;
  closeMail(): void;
  /** The rail's button: open when closed, closed when open. */
  toggle(): void;
}

/** The page's own address, so opening it leaves the map, the trash and Settings; closing goes back to the console on `behind`. */
export function routeMail(
  router: Pick<ConsoleRouter, "push" | "replace">,
  open: boolean,
  workspaceId: string,
  slug: string,
  { me, address = MAIL_HOME, behind = null, cleanUrls = false, pageReturn = null }: { me?: string; address?: MailAddress; behind?: string | null; cleanUrls?: boolean; pageReturn?: PageReturn | null } = {},
): MailRoute {
  const go = (to: MailAddress, how: "push" | "replace") => {
    // What the page was last showing, so Mail opens there again while the flag is on (SUPA-527); off keeps today's home.
    pageReturn?.keepAddress(to);
    router[how](mailHref(slug, to));
  };
  const openMail = () => openWhenHere(() => go(pageReturn?.address() ?? MAIL_HOME, "push"));
  const closeMail = () => {
    // Leaving Mail keeps the address it was showing, including a deep link that was opened directly and never moved.
    pageReturn?.keepAddress(address);
    router.push(behind === null ? browseHref(slug, { cleanUrls }) : noteHref(slug, behind, undefined, { cleanUrls }));
  };
  return {
    open,
    workspaceId,
    slug,
    ...(me === undefined ? {} : { me }),
    address,
    go,
    openMail,
    openThread: (path: string) => {
      // Asked for as it opens, so a press taken back leaves nothing for the next visit.
      const show = () => {
        wantThread(path);
        go({ ...MAIL_HOME, note: path }, "push");
      };
      if (open) show();
      else openWhenHere(show);
    },
    closeMail,
    // Pressed again while the page is still waited for: the press is taken back.
    toggle: () => (open ? closeMail() : stopWaitingForMail() ? undefined : openMail()),
  };
}

/*
  Which conversation Agent Mail should show when it next draws, asked for from outside the page (Dev2, 2026-11-26:
  "clicking open your mail doesnt open up in the actual mail page, it opens up the note"). The new page reads it from
  its address; this is for the older one, which reads none.
*/
let wanted: string | null = null;
const wanting = new Set<(path: string) => void>();

/** Ask Agent Mail for the conversation at `path`: a page already open switches to it, a page opening starts on it. */
export function wantThread(path: string): void {
  wanted = path;
  for (const listener of wanting) listener(path);
}

/** The page takes the asked-for conversation once, and hears later asks while it is open. */
export function takeWantedThread(): string | null {
  const path = wanted;
  wanted = null;
  return path;
}

export function onWantedThread(listener: (path: string) => void): () => void {
  wanting.add(listener);
  return () => {
    wanting.delete(listener);
  };
}

/**
 * Handed down from the console layout, for the map's reason (`MapRouteContext`):
 * the Mail button is on the right rail, the page in the document slot. Absent
 * outside the console layout (the homepage, the demo, a visitor), and then no
 * Mail button is drawn and no page can open.
 */
const MailRouteContext = createContext<MailRoute | undefined>(undefined);

export const MailRouteProvider = MailRouteContext.Provider;

export function useMailRoute(): MailRoute | undefined {
  return useContext(MailRouteContext);
}

/** The route the layout provides, and choosing a note or folder in the tree leaves it, as it leaves the map. */
/** What the console knows that the Mail route needs: not in a demo or for a visitor, and the reader's `@handle`. */
export function mailRouteFacts(
  data: {
    demo: boolean;
    selectedContextId: string | null;
    files: { selectedPath: string | null };
    viewer: { name: string };
    contexts?: readonly { id: string; slug: string; role?: string }[];
  },
  visitor: unknown,
): {
  available: boolean;
  workspaceId: string | null;
  selectedPath: string | null;
  me?: string;
  slug?: string;
  scope?: CacheScope;
} {
  const here = data.contexts?.find((each) => each.id === data.selectedContextId);
  const slug = here?.slug;
  const tier = visibilityTierForRole(here?.role);
  return {
    ...(slug === undefined ? {} : { slug }),
    available: !data.demo && visitor === undefined,
    workspaceId: data.selectedContextId,
    selectedPath: data.files.selectedPath,
    ...(data.viewer.name.startsWith("@") ? { me: data.viewer.name } : {}),
    ...(tier === "unknown" ? {} : { scope: tier }),
  };
}

/**
 * The tab strip's label override: while Agent Mail fills the document slot, the active tab says so rather than naming
 * the note behind it (Dev2's screenshot, 2026-11-26: the tab read "seyi" over the Mail page). Otherwise the title being
 * typed, as before.
 */
export function mailTabLabel<T extends { path: string; label: string | null }>(
  route: MailRoute | undefined,
  activePath: string | null,
  titleEdit: T | null | undefined,
  meeting: string | null = null,
): { path: string; label: string | null } | null | undefined {
  if (route?.open === true && activePath !== null) return { path: activePath, label: "Agent Mail" };
  if (meeting !== null && activePath !== null) return { path: activePath, label: meeting };
  return titleEdit;
}

/** What the console's address has open besides Mail and the note: a full page, Settings, or a panel on the right. */
export function openBeside(params: Partial<Record<"mapOpen" | "trashOpen" | "orgOpen" | "vaultOpen" | "meetingsOpen" | "texOpen" | "openSettingsSection" | "openSettingsHome", unknown>>): string {
  const { mapOpen, trashOpen, orgOpen, vaultOpen, meetingsOpen, texOpen, openSettingsSection, openSettingsHome } = params;
  return JSON.stringify([mapOpen, trashOpen, orgOpen, vaultOpen, meetingsOpen, texOpen, openSettingsSection, openSettingsHome].map((each) => each ?? false));
}

export function useConsoleMailRoute(
  router: ConsoleRouter,
  /** What a mail address asks for; null on any other page. `true` for the address the page had before. */
  asked: MailAddress | true | null,
  {
    available,
    workspaceId,
    selectedPath,
    me,
    slug,
    scope,
  }: {
    available: boolean;
    workspaceId: string | null;
    selectedPath: string | null;
    me?: string;
    slug?: string;
    scope?: CacheScope;
  },
  /** What else the address has open (`openBeside`): another map, page or panel is a later choice than Mail. */
  beside = "",
): MailRoute | undefined {
  const cleanUrls = useCleanUrls();
  const open = asked !== null;
  const address = asked === null || asked === true ? undefined : asked;
  // The params are a new object on every render; what they say is what the page is remade for.
  const said = JSON.stringify(address ?? null);
  // Where Mail was last showing, while the flag is on (SUPA-527); off keeps the home the button always opened.
  const keepPages = useFlagWhereConnected("app.page-return-memory");
  const pageReturn = useMemo(
    () => (keepPages && available && workspaceId !== null && scope !== undefined && me !== undefined && me !== "" ? pageReturnFor(workspaceId, scope, me) : null),
    [keepPages, available, workspaceId, scope, me],
  );
  const route = useMemo(
    () =>
      available && workspaceId !== null && slug !== undefined
        ? routeMail(router, open, workspaceId, slug, { me, address, behind: selectedPath, cleanUrls, pageReturn })
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `said` is `address`.
    [available, router, open, said, workspaceId, me, slug, selectedPath, cleanUrls, pageReturn],
  );
  const old = asked === true && workspaceId !== null && slug !== undefined ? { workspaceId, slug } : undefined;
  useEffect(() => {
    // The legacy `?mail=1` redirect is not a visit to Mail home: replace straight to it without overwriting the address
    // the person last had open in Mail.
    if (old === undefined) return;
    router.replace(mailHref(old.slug, MAIL_HOME));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `old` says the same workspace and slug.
  }, [old?.workspaceId, old?.slug]);
  // Another note, another workspace, another page or panel, or Mail itself: a wait for it is over.
  useEffect(() => () => void stopWaitingForMail(), [selectedPath, workspaceId, open, beside]);
  const last = useRef(selectedPath);
  const close = route?.closeMail;
  useEffect(() => {
    const changed = last.current !== selectedPath;
    last.current = selectedPath;
    if (changed && open && selectedPath !== null) close?.();
  }, [selectedPath, open, close]);
  return route;
}
