/**
 * Agent Mail's own address, `/mail/<workspace>/<note path>` (Seyi, 2026-12-22: "replacing console with mail, that way
 * refreshing keeps you in the mail view still using note paths as the navigation"): the console's address of a note with
 * one word changed. The path is the note a chat's mail is kept in, or a page open beside the asks. Pure.
 */

import { isNotePath, withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import { normalizeWorkspaceSlug } from "../../../urls/cleanUrls";
import { noteFromPathSegments, safeNotePath, slugFromSegment } from "../../nav";
import { REVIEW_PATH } from "./reviewPane";

export const MAIL_ROOT = "/mail";

/** What the page is showing, as an address says it. Everything null in the inbox is the page as it first opens. */
export interface MailAddress {
  view: "inbox" | "team" | "asks" | "closed" | "tex";
  /** The note a chat's mail is kept in, or a page that asks something. */
  note: string | null;
  /** The thread open in that note: `t_8f2a`. */
  thread: string | null;
  /** The page open over the thread. */
  page: string | null;
  /** Someone there is no mail with yet, so no note either: a position or a bot. */
  to: string | null;
  /** The words being searched for; "" for a search just opened. */
  find: string | null;
}
export const MAIL_HOME: MailAddress = { view: "inbox", note: null, thread: null, page: null, to: null, find: null };

type Param = string | string[] | undefined;
export type MailParams = Readonly<Record<string, Param>>;

const VIEWS: readonly MailAddress["view"][] = ["team", "asks", "closed", "tex"];
/** A thread's id within its note, and the opener's time where a newer thread took it (`mailRows/seen.js`). */
const THREAD = /^t_[a-z0-9]{1,24}(?:~[1-9]\d{0,14})?$/;
const TO = /^@?[a-z0-9][a-z0-9._-]{0,63}$/i;
const MAX_FIND = 200;
const one = (value: Param): string | null => (Array.isArray(value) ? value[0] : value) ?? null;
const page = (value: Param): string | null => {
  const path = one(value);
  return path === null ? null : safeNotePath(path);
};

/** Whether an address is Agent Mail's, and the workspace it names. */
export function mailSlugFrom(pathname: string): string | null {
  const [root, segment] = pathname.split(/[?#]/)[0]!.split("/").filter(Boolean);
  if (root !== "mail" || segment === undefined) return null;
  return normalizeWorkspaceSlug(slugFromSegment(segment));
}

/** A route as the router holds it; one not drawn yet keeps the routes under it in its own `params`. */
interface HeldRoute {
  name?: string;
  params?: object;
}

/** Decoded as the router's own hooks do it. */
const decoded = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/**
 * The address's own params. The router's merged ones also carry what the layouts above were first opened with, so once
 * the page had been loaded on a note, an address with none (`?to=`, Tex, the plain page) still read as that note's, and
 * pressing somebody there is no mail with did nothing (Dev, 2026-12-23). `focused` is the route on screen, whose params
 * are the address's alone; before the router can say it, the path says whether a note is named at all.
 */
export function mailParamsAt(pathname: string, merged: MailParams, focused?: HeldRoute): MailParams {
  const own = paramsUnder("mail", merged, focused);
  if (pathname.split("/").filter(Boolean).length > 2) return own;
  const { note: _, ...rest } = own;
  return rest;
}

/** The params of the route on screen when it is one of `root`'s, else `merged`. */
export function paramsUnder(root: string, merged: MailParams, focused?: HeldRoute): MailParams {
  let { name, params } = focused ?? {};
  while (params !== undefined && "screen" in params && typeof params.screen === "string") {
    name = params.screen;
    params = "params" in params && typeof params.params === "object" ? (params.params ?? undefined) : undefined;
  }
  return name?.startsWith(`${root}/`) === true && params !== undefined
    ? Object.fromEntries(Object.entries(params as MailParams).map(([key, value]) => [key, Array.isArray(value) ? value.map(decoded) : typeof value === "string" ? decoded(value) : undefined]))
    : merged;
}

/** A formal review's `rv-` id is no note: it is kept whole, never given `.md` (SUPA-521). An old `rv-….md` link still names it. */
const reviewIdOf = (named: string): string | null => {
  if (REVIEW_PATH.test(named)) return named;
  const bare = withoutTextExtension(named);
  return isNotePath(named) && REVIEW_PATH.test(bare) ? bare : null;
};

/** What an address asks for. Anything in it that isn't one of these is dropped, never guessed at. */
export function mailAddressFrom(params: MailParams): MailAddress {
  const view = VIEWS.find((each) => each === one(params.view)) ?? "inbox";
  // The console's clean address leaves the ending off, and a chat is always a note.
  const named = noteFromPathSegments(params.note);
  const review = named === null ? null : reviewIdOf(named);
  const note = review ?? (named === null || isNotePath(named) ? named : `${named}.md`);
  const [thread, to, find] = [one(params.thread), one(params.to), one(params.q)];
  return {
    view,
    note,
    thread: note !== null && thread !== null && THREAD.test(thread) ? thread : null,
    page: note === null ? null : page(params.page),
    to: note === null && to !== null && TO.test(to) ? to : null,
    find: find === null ? null : find.slice(0, MAX_FIND),
  };
}

/**
 * The address of what is showing. The note's path is written whole, its `.md` with it: mail between two positions is
 * kept in notes like `pos-1--pos-4.md`, which the console's shorter form can't say and read back.
 */
export function mailHref(slug: string, address: MailAddress = MAIL_HOME): string {
  const base = [MAIL_ROOT, slug, ...(address.note?.split("/").map(encodeURIComponent) ?? [])].join("/");
  const query = [
    ["view", address.view === "inbox" ? null : address.view],
    ["thread", address.thread],
    ["page", address.page],
    ["to", address.to],
    ["q", address.find],
  ]
    .filter((each): each is [string, string] => each[1] !== null)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  return query === "" ? base : `${base}?${query}`;
}

/** An address as it will be read again from the bar: what can't be said in one is left out here and not later. */
export function readBack(address: MailAddress): MailAddress {
  const [path, query = ""] = mailHref("m", address).split("?") as [string, string?];
  const note = path.split("/").slice(3).map(decodeURIComponent);
  return mailAddressFrom({ ...Object.fromEntries(new URLSearchParams(query)), ...(note.length === 0 ? {} : { note }) });
}

export const sameAddress = (a: MailAddress, b: MailAddress): boolean => (Object.keys(MAIL_HOME) as (keyof MailAddress)[]).every((key) => a[key] === b[key]);
