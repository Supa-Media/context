/**
 * The Organization app's own address, `/org/<workspace>` (Seyi, 2026-12-25), and what it is showing in the query: the
 * office, one team, and the position or area whose panel is open, so a link and a reload come back to it. Pure.
 */
import { normalizeWorkspaceSlug } from "../../../urls/cleanUrls";
import { safeNotePath, slugFromSegment } from "../../nav";
import { paramsUnder, type MailParams } from "../../mail/page/mailAddress";

export const ORG_ROOT = "/org";

export interface OrgAddress {
  readonly view: "chart" | "office";
  /** Only this position and the people under it. */
  readonly team: string | null;
  /** The position whose panel is open. */
  readonly seat: string | null;
  /** The area whose panel is open: its folder. */
  readonly area: string | null;
}
export const ORG_HOME: OrgAddress = { view: "chart", team: null, seat: null, area: null };

const SEAT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const one = (value: string | string[] | undefined): string | null => (Array.isArray(value) ? value[0] : value) ?? null;
const seat = (value: string | string[] | undefined): string | null => {
  const id = one(value);
  return id !== null && id.length <= 100 && SEAT.test(id) ? id : null;
};

/** The workspace an address of the app names; null on any other page. */
export function orgSlugFrom(pathname: string): string | null {
  const [root, segment] = pathname.split(/[?#]/)[0]!.split("/").filter(Boolean);
  return root !== "org" || segment === undefined ? null : normalizeWorkspaceSlug(slugFromSegment(segment));
}

/** The address's own params: the router's merged ones also carry the layouts' (`mailAddress.ts`). */
export const orgParamsAt = (merged: MailParams, focused?: { name?: string; params?: object }): MailParams => paramsUnder("org", merged, focused);

/** What an address asks for. Anything that isn't one of these is dropped, never guessed at. */
export function orgAddressFrom(params: MailParams): OrgAddress {
  const area = one(params.area);
  const open = seat(params.seat);
  return {
    view: one(params.view) === "office" ? "office" : "chart",
    team: seat(params.team),
    seat: open,
    area: open !== null || area === null ? null : safeNotePath(area),
  };
}

export function orgHref(slug: string, address: OrgAddress = ORG_HOME): string {
  const query = [
    ["view", address.view === "chart" ? null : address.view],
    ["team", address.team],
    ["seat", address.seat],
    ["area", address.area],
  ]
    .filter((each): each is [string, string] => each[1] !== null)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  return `${ORG_ROOT}/${slug}${query === "" ? "" : `?${query}`}`;
}
