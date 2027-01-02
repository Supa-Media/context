/**
 * The website's folder wherever it is nested (owner, 2026-10-21;
 * `docs/decisions/websites.md`, "The website folder can be nested").
 *
 * The site keeps naming its pages under `website/` — the route index, the
 * published copies, every check and every visitor read — so moving or
 * renaming the folder never changes a page's address or takes it off the
 * site. Only the reads that judge who may see a note translate that name to
 * the folder doing the website's job now (`siteNotes.ts` `siteRootFor`), and answer under the
 * name they were asked by. Judging at the real folder is what reading it by
 * its real name would give, so this never widens what anyone sees; judging at
 * the default name, which no row holds once the folder has moved, would read
 * every page as private and empty the site.
 */

import { DEFAULT_WEBSITE_ROOT } from "../../shared/src/websiteRoutes.ts";

/** Whether `path` is written under the website's default name. */
export function namesWebsite(path: string): boolean {
  return path === DEFAULT_WEBSITE_ROOT || path.startsWith(`${DEFAULT_WEBSITE_ROOT}/`);
}

/** `website/about.md` where the folder is now: `Work/site/about.md`. Other paths are returned as they are. */
export function realSitePath(root: string, path: string): string {
  if (root === DEFAULT_WEBSITE_ROOT || !namesWebsite(path)) return path;
  return `${root}${path.slice(DEFAULT_WEBSITE_ROOT.length)}`;
}

/** The other way: `Work/site/about.md` named as the site names it, or null for a path outside the folder. */
export function siteNameOf(root: string, path: string): string | null {
  if (path === root) return DEFAULT_WEBSITE_ROOT;
  if (path.startsWith(`${root}/`)) return `${DEFAULT_WEBSITE_ROOT}${path.slice(root.length)}`;
  return null;
}
