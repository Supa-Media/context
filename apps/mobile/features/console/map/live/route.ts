import { browseHref, noteHref } from "../../nav";
import type { ConsoleRouter } from "../../layout/types";

/**
 * Whether the URL has the live map open: `?map=1`, beside `?note=`, so Browse
 * and the tree stay mounted under it and Back and a shared link both find it.
 * Anything but `1` is closed.
 *
 * This is the workspace map the sidebar's Map button opens. The old
 * `/console/map` constellation route is a different page and is left alone.
 */
export function mapFromQuery(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "1";
}

export function mapHref(slug: string): string {
  return `${browseHref(slug)}?map=1`;
}

/** The map's address, as the console's pieces use it. */
export interface MapRoute {
  open: boolean;
  openMap(): void;
  closeMap(): void;
  /** The sidebar button: open when closed, closed when open. */
  toggle(): void;
  /**
   * A note in another workspace, from the all-workspaces map or the feed: its
   * own address, so the console switches workspace the way a link would. A
   * note in the workspace on screen is opened with `files.select` instead.
   */
  openNoteIn(slug: string, path: string): void;
}

/**
 * The map is one page in the document slot at a time with Settings, so
 * opening it closes Settings; closing it clears only its own key.
 */
export function routeMap(router: Pick<ConsoleRouter, "setParams" | "push">, open: boolean): MapRoute {
  const openMap = () => router.setParams({ map: "1", settings: undefined, trash: undefined, vault: undefined, mail: undefined, org: undefined, meeting: undefined });
  const closeMap = () => router.setParams({ map: undefined });
  return {
    open,
    openMap,
    closeMap,
    toggle: () => (open ? closeMap() : openMap()),
    openNoteIn: (slug, path) => router.push(noteHref(slug, path)),
  };
}
