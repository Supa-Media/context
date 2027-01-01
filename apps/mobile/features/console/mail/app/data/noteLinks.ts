/**
 * Which of the links in mail, and in a page open beside it, are notes: Agent Mail opens those itself (Seyi, 2026-12-23:
 * "whenever I click on a context console link or link to a note, I want it to show up in the mail view, and not take me
 * to the console"). Every address a note goes by is read here: the console's, Agent Mail's own, the readable
 * `/note/@slug/...`, a wiki link and a path. Anything else is somebody else's page. Pure.
 *
 * This decides only where a link opens. What it opens is read from the server as its reader, like any page.
 */

import { createContext, useContext } from "react";
import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import { indexByName, parseLinks, resolveLink } from "@context/shared/src/links";
import { archiveFolderNow } from "../../../files/jobIcons/jobFoldersNow";
import { RESERVED_CONSOLE_ROOT_SEGMENTS } from "@context/shared/src/cleanUrls.cjs";
import { commentFromQuery } from "../../../files/comments/wantedThread";
import { mailAddressFrom, sameAddress, MAIL_HOME, type MailAddress } from "../../page/mailAddress";
import { noteFromPathSegments, noteFromQuery, noteHref, safeNotePath, slugFromSegment } from "../../../nav";
import { noteLinkPath } from "../../../noteLink";
import { cleanPathIndexOf, resolveCleanNotePath, type CleanPathIndex } from "../../../../urls/cleanUrls";
import type { PageLink } from "../parts/MailWords";
import { pageName } from "./words";

export interface NoteLinks {
  /** The page or chat a link opens here, or null for one that is not a note. */
  read: (href: string) => PageLink | null;
  /** A note of this workspace by its path; a folder is its front page. Null for what this page can't show. */
  at: (path: string) => PageLink | null;
  /** A message's words, with its wiki links and paths to notes written as links to them. */
  link: (words: string) => string;
}

/** Where mail is kept, so what a path in a message is relative to. */
const MAIL_FOLDER = "inbox/mail/";
const FROM = `${MAIL_FOLDER}message.md`;
const OURS = "https://context.lc";

const once = <T,>(make: () => T): (() => T) => {
  let made: { value: T } | null = null;
  return () => (made ??= { value: make() }).value;
};
const decoded = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/** What Context keeps for itself (`.context/`) is no page. */
const kept = (path: string): boolean => /(^|\/)\./.test(path);

/** The path after our own host, or null for another site's address. */
function ourPath(href: string, origins: readonly string[]): string | null {
  if (/^\/(?!\/)/.test(href)) return href;
  const app = /^context:\/\/(note\/.*)$/i.exec(href);
  if (app !== null) return `/${app[1]!}`;
  const web = /^(https?:\/\/[^/?#\\]+)(\/.*)$/i.exec(href);
  return web !== null && origins.includes(web[1]!.toLowerCase()) ? web[2]! : null;
}

/** `paths`: every note this workspace is known to hold; empty until they are read. `origins`: this app's own hosts. */
export function noteLinks({ slug, paths, origins = [] }: { slug: string; paths: readonly string[]; origins?: readonly string[] }): NoteLinks {
  const here = slug.toLowerCase();
  const hosts = [OURS, ...origins.map((each) => each.toLowerCase())];
  const known = once(() => new Set(paths));
  const names = once(() => indexByName(paths, [archiveFolderNow()]));
  const clean = once<CleanPathIndex>(() => cleanPathIndexOf({}, paths));

  const at = (path: string): PageLink | null => {
    const safe = safeNotePath(path);
    if (safe === null || kept(safe)) return null;
    const front = `${safe}/about.md`;
    const note = isNotePath(safe) ? safe : known().has(front) ? front : null;
    return note === null ? null : { path: note, href: noteHref(slug, note), title: pageName(note) };
  };
  const inside = (workspace: string, path: string): PageLink | null => {
    if (workspace.toLowerCase() === here) return at(path);
    if (!isNotePath(path) || kept(path)) return null;
    return { path, href: noteHref(workspace, path), title: pageName(path), workspace: workspace.toLowerCase() };
  };
  /** The console's address is a note's name made plain, so it is looked up. One not known yet is taken at its word,
      unless it is a screen of the console's (`settings/billing`) or a single word, which may be one. */
  const stored = (workspace: string, path: string): string | null => {
    const found = workspace.toLowerCase() === here ? resolveCleanNotePath(clean(), path) : null;
    if (found !== null) return found;
    if (/\.[a-z0-9]{1,8}$/i.test(path)) return path;
    return path.includes("/") && !RESERVED_CONSOLE_ROOT_SEGMENTS.has(path.split("/")[0]!) ? `${path}.md` : null;
  };
  const chatAt = (address: MailAddress): PageLink => ({ path: address.note ?? "", href: "", title: address.note === null ? "Agent Mail" : pageName(address.note), address });

  const read = (href: string): PageLink | null => {
    const path = ourPath(href.trim(), hosts);
    if (path === null) return null;
    const [, before = "", search = ""] = /^([^?#]*)(?:\?([^#]*))?/.exec(path) ?? [];
    const [root, first, ...rest] = before.split("/").filter((each) => each !== "").map(decoded);
    if (root === undefined || first === undefined) return null;
    const query = new URLSearchParams(search);
    const workspace = slugFromSegment(first);
    if (root === "note" || root === "p") {
      const note = first.startsWith("@") ? noteFromPathSegments(rest) : null;
      return note === null ? null : inside(workspace, note);
    }
    if (root === "mail") {
      const address = mailAddressFrom({ ...Object.fromEntries(query), ...(rest.length === 0 ? {} : { note: rest }) });
      // A page open beside the asks is that page; anything else is a place in this mailbox.
      if (address.note !== null && address.thread === null && !address.note.startsWith(MAIL_FOLDER)) return inside(workspace, address.note);
      return workspace.toLowerCase() === here && !sameAddress(address, MAIL_HOME) ? chatAt(address) : null;
    }
    if (root !== "console") return null;
    const asked = noteFromQuery(query.get("note") ?? undefined);
    const named = asked === null ? noteFromPathSegments(rest) : null;
    const note = asked ?? (named === null ? null : stored(workspace, named));
    if (note === null) return null;
    if (workspace.toLowerCase() === here && note.startsWith(MAIL_FOLDER) && isNotePath(note)) return chatAt({ ...MAIL_HOME, note });
    const page = inside(workspace, note);
    const comment = commentFromQuery(query.get("comment") ?? undefined);
    return page === null || comment === null ? page : { ...page, comment };
  };

  const link = (words: string): string => {
    if (!words.includes("](") && !words.includes("[[")) return words;
    let out = "";
    let done = 0;
    for (const each of parseLinks(words)) {
      if (each.embed || each.start < done) continue;
      const wiki = each.kind === "wiki";
      const open = wiki ? each.start - 2 : words.lastIndexOf("[", words.lastIndexOf("](", each.start));
      const end = words.indexOf(wiki ? "]]" : ")", each.end);
      if (open < done || end === -1) continue;
      const target = each.target.trim();
      const address = /^(?:\/(?:console|mail|note|p)\/|context:\/\/note\/)/i.test(target);
      const path = address ? null : resolveLink(each, FROM, names());
      // A path that is no note here is somebody's file, and stays words.
      if (address ? read(target) === null : path === null || !known().has(path)) continue;
      const to = address ? `${OURS}${target.replace(/^context:\//i, "")}` : `${OURS}${noteLinkPath(slug, path!)}`;
      const label = wiki ? /\|([^\]]*)/.exec(words.slice(each.end, end))?.[1]?.trim() || pageName(target.split("#")[0]!) : words.slice(open + 1, words.lastIndexOf("](", each.start));
      out += `${words.slice(done, open)}[${label}](${to.replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
      done = end + (wiki ? 2 : 1);
    }
    return out + words.slice(done);
  };

  return { read, at, link };
}

/** Null where the page has no workspace to read links against. */
export const NoteLinksContext = createContext<NoteLinks | null>(null);
export const useNoteLinks = (): NoteLinks | null => useContext(NoteLinksContext);
