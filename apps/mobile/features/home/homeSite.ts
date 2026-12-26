import { parseWebsitePage } from "@context/shared";
import { FRONT_NOTES } from "../../../mcp/src/lists/grammar.js";
import type { FileEntry, FolderListing } from "../console/files/types";
import type { DemoContextTree } from "../console/placeholderData/treeHelpers";
import type { LegalPageContent } from "../legal/LegalPage";
import { privacyContent, supportContent, termsContent } from "../legal/content";
import { BUILT_IN_PAGES } from "./builtInPages";

/**
 * The homepage as a workspace: what its tree holds, which file each page is,
 * and where a link inside it goes.
 *
 * Pure, so the rules a visitor meets (which pages are listed and in what
 * order, which links leave the shell, what an unknown page draws) are tested
 * here rather than found by clicking.
 */

/** What the switcher shows. The homepage is `@context`, not a customer's handle. */
export const HOME_WORKSPACE_LABEL = "@context";

export interface HomePage {
  /** The file under `website/` (`Legal/privacy.md`); the live site's only. */
  path?: string;
  routePath: string;
  title: string;
  /** Markdown with no frontmatter. */
  markdown: string;
}

/** A built-in page, keyed by its file stem: `index` is `/`, `pricing` is `/pricing`. */
export function builtInPage(stem: string, source: string): HomePage {
  const parsed = parseWebsitePage(source);
  return {
    routePath: stem === "index" ? "/" : `/${stem}`,
    title: parsed.title ?? stem,
    markdown: parsed.body,
  };
}

/** The built-in site, in the order its files list them. */
export const BUILT_IN_SITE: readonly HomePage[] = Object.entries(BUILT_IN_PAGES).map(
  ([stem, source]) => builtInPage(stem, source),
);

/** Privacy and Terms, as two more notes in the tree rather than two pages outside it. */
export function legalMarkdown(content: LegalPageContent, standalone: string): string {
  const sections = content.sections
    .map((section) => `## ${section.title}\n\n${section.body.join("\n\n")}`)
    .join("\n\n");
  return (
    `# ${content.title}\n\n*Updated ${content.updated}*\n\n${content.intro}\n\n` +
    `This is also on [its own page](${standalone}), to link to or print.\n\n${sections}\n`
  );
}

/*
  Also real routes, `/privacy`, `/terms` and `/support`, which stay: a policy
  needs an address of its own to be linked from a consent screen, and the App
  Store listing needs one for support. The link inside each
  note is how the homepage reaches them (`APP_ROUTES`).
*/
export const LEGAL_PAGES: readonly HomePage[] = [
  { routePath: "/legal/privacy", title: "Privacy", markdown: legalMarkdown(privacyContent, "/privacy") },
  { routePath: "/legal/terms", title: "Terms", markdown: legalMarkdown(termsContent, "/terms") },
  { routePath: "/legal/support", title: "Support", markdown: legalMarkdown(supportContent, "/support") },
];

/**
 * The one private note, which is what shows how visibility works: it carries
 * the private marker in the tree, and says what that means when it is opened.
 * It says plainly that the visitor is seeing the owner's view, because a
 * teammate would never see a private note listed at all.
 */
export const PRIVATE_PAGE: HomePage = {
  routePath: "/roadmap",
  title: "Roadmap",
  markdown:
    "# Roadmap\n\n" +
    "This note is private. You can see it here because this page shows `@context` the way its " +
    "owner sees it.\n\n" +
    "A teammate would not see this note in the tree at all, and neither would their AI. " +
    "Private notes are left out, not greyed out.\n\n" +
    "[<kbd>See who sees what</kbd>](/who-sees-what)\n",
};

/** Paths the tree and tabs address pages by, so labels and order come for free. */
const LEGAL_FOLDER = "Legal";

function fileName(title: string): string {
  // A title is somebody's words; a slash in one would read as a folder.
  return `${title.replace(/[/\\]/g, "-").trim() || "Untitled"}.md`;
}

export interface HomeTree {
  tree: DemoContextTree;
  /** Tree path → page. */
  pages: ReadonlyMap<string, HomePage>;
  /** Route path → tree path. */
  paths: ReadonlyMap<string, string>;
}

/**
 * The tree for the live site: `website/`'s own folders, each note where its
 * file is, in the order the site gives (`nav:` first, then by path). Numbered
 * so the tree keeps that order (the number is a sort prefix, which the tree
 * never draws); a folder takes the place of its first note. Nothing is added:
 * no private note, no Legal of the shell's own.
 */
export function liveHomeTree(site: readonly HomePage[], icons: Readonly<Record<string, string>> = {}): HomeTree {
  const pages = new Map<string, HomePage>();
  const paths = new Map<string, string>();
  const entries: Record<string, FileEntry[]> = { "": [] };
  const folders = new Map<string, string>();
  const numbered = (parent: string, name: string) => {
    const at = parent === "" ? "" : `${parent}/`;
    return `${at}${String(entries[parent]!.length + 1).padStart(2, "0")}-${name}`;
  };
  for (const page of site) {
    const file = page.path ?? `${page.routePath === "/" ? "index" : page.routePath.slice(1)}.md`;
    const segments = file.split("/");
    let parent = "";
    let route = "";
    for (const segment of segments.slice(0, -1)) {
      route = `${route}/${segment}`;
      let folder = folders.get(route);
      if (folder === undefined) {
        folder = numbered(parent, segment.replace(/\\/g, "-") || "Untitled");
        folders.set(route, folder);
        entries[parent]!.push({ ...entry(folder), kind: "folder" });
        entries[folder] = [];
      }
      parent = folder;
    }
    /*
      A folder's own note (`about.md`, `overview.md`, `README.md`) keeps its
      name: it is what makes its folder a project (`FRONT_NOTES`), and where a
      scene's "marks … as" writes the status. Not `index.md`, which is how the
      site sends a page that names a folder, drawn by its title like any page.
    */
    const leaf = segments[segments.length - 1]!;
    const front = parent !== "" && leaf !== "index.md" && FRONT_NOTES.includes(leaf);
    const path = front ? `${parent}/${leaf}` : numbered(parent, fileName(page.title));
    pages.set(path, page);
    paths.set(page.routePath, path);
    entries[parent]!.push(entry(path));
  }
  const notes: Record<string, string> = {};
  for (const [path, page] of pages) notes[path] = page.markdown;
  const listings: Record<string, FolderListing> = {};
  for (const [path, list] of Object.entries(entries)) listings[path] = listing(path, list);
  // Each icon onto its folder as the tree names it (`projects` → `02-projects`).
  const folderIcons: Record<string, string> = {};
  for (const [route, folder] of folders) {
    const icon = Object.prototype.hasOwnProperty.call(icons, route.slice(1)) ? icons[route.slice(1)] : undefined;
    if (icon !== undefined) folderIcons[folder] = icon;
  }
  return {
    pages,
    paths,
    tree: {
      listings,
      notes,
      icons: folderIcons,
      defaultSelection: paths.get("/") ?? [...pages.keys()][0] ?? "",
      defaultExpanded: [...folders.values()],
      readOnlyReason: "This workspace is read only. Make your own to start writing.",
    },
  };
}

/**
 * The tree for the built-in pages: numbered in menu order so the tree keeps
 * it, then the private note, then Legal.
 */
export function homeTree(site: readonly HomePage[]): HomeTree {
  const pages = new Map<string, HomePage>();
  const paths = new Map<string, string>();
  const root: FileEntry[] = [];
  const add = (path: string, page: HomePage, over: Partial<FileEntry> = {}) => {
    pages.set(path, page);
    paths.set(page.routePath, path);
    return entry(path, over);
  };
  const listed = [...site, PRIVATE_PAGE];
  listed.forEach((page, index) => {
    const path = `${String(index + 1).padStart(2, "0")}-${fileName(page.title)}`;
    root.push(add(path, page, page === PRIVATE_PAGE ? { visibility: "private", exception: true } : {}));
  });
  root.push({ ...entry(LEGAL_FOLDER), kind: "folder" });
  const legal = LEGAL_PAGES.map((page) => add(`${LEGAL_FOLDER}/${fileName(page.title)}`, page));
  const notes: Record<string, string> = {};
  for (const [path, page] of pages) notes[path] = page.markdown;
  const first = paths.get("/") ?? [...pages.keys()][0] ?? "";
  return {
    pages,
    paths,
    tree: {
      listings: {
        "": listing("", root),
        [LEGAL_FOLDER]: listing(LEGAL_FOLDER, legal),
      },
      notes,
      defaultSelection: first,
      defaultExpanded: [LEGAL_FOLDER],
      readOnlyReason: "This workspace is read only. Make your own to start writing.",
    },
  };
}

function entry(path: string, over: Partial<FileEntry> = {}): FileEntry {
  return {
    kind: "file",
    path,
    name: path.slice(path.lastIndexOf("/") + 1),
    visibility: "team",
    inherited: "team",
    exception: false,
    // `readOnly` is the generated-file marker (`privacy.md`); nothing here is
    // that. The browser's `canEdit: false` is what keeps every note unwritable.
    readOnly: false,
    ...over,
  };
}

function listing(path: string, entries: FileEntry[]): FolderListing {
  return { path, folderDefault: "team", entries, truncated: false, manifestUsable: true };
}

/** What an unknown `?page=` draws, in the shell's own voice. */
export const MISSING_PAGE_MARKDOWN =
  "# Nothing here\n\nThis page doesn't exist, or isn't published yet.\n\n[<kbd>Go to Welcome</kbd>](/)\n";

/**
 * Paths that belong to the app rather than to the site. A link to one leaves
 * the shell for that screen; every other root-relative link is a page.
 */
const APP_ROUTES = ["/login", "/join/", "/console", "/connect", "/invite", "/privacy", "/support", "/terms", "/workspace/new", "/s/"];

export type HomeLink = { kind: "page"; routePath: string } | { kind: "app"; href: string };

/** Where a root-relative link inside a page goes. Anything else was already refused. */
export function homeLink(href: string): HomeLink | null {
  const raw = href.split("#")[0]!.split("?")[0]!;
  let routePath: string;
  try {
    routePath = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (!routePath.startsWith("/") || routePath.startsWith("//")) return null;
  const app = APP_ROUTES.some((route) =>
    route.endsWith("/") ? routePath.startsWith(route) : routePath === route || routePath.startsWith(`${route}/`),
  );
  if (app) return { kind: "app", href: raw };
  const trimmed = routePath.length > 1 ? routePath.replace(/\/+$/, "") : routePath;
  return { kind: "page", routePath: trimmed === "" ? "/" : trimmed };
}

/**
 * The address a link in the editor meant, when it names no note here.
 *
 * The editor resolves every link as a note path, so `[Create Workspace](/login)`
 * arrives as `login.md`. On the homepage that is not a note to open (opening
 * it made an empty one and left the visitor typing, the owner's report of
 * 2026-09-26): it is the address it was written as, and the shell follows it.
 */
export function noteLinkHref(path: string): string {
  const page = path.replace(/\.md$/i, "");
  return page === "index" ? "/" : `/${page}`;
}

/**
 * The first path segments the app answers itself, so a site page can never
 * be addressed by one of them. Expo Router matches these before the dynamic
 * `[handle]` route that clean page addresses arrive through, so a page called
 * `login` is still `/?page=login`, never `/login`.
 *
 * Every top-level route under `app/` (groups flattened) must be here —
 * `homeSite.test.ts` reads the directory and fails on one that is missing. The
 * rest are the edge's own (`infra/router`): the bundle, the auth endpoints and
 * the preview card.
 */
export const APP_SEGMENTS: ReadonlySet<string> = new Set([
  "add-gmail",
  "alert",
  "admin",
  "authorize",
  "connect",
  "console",
  "data",
  "dev-sign-in",
  "download",
  "e2e-fixture",
  "invite",
  "join",
  "lab",
  "login",
  "mail",
  "meetings",
  "not-me",
  "note",
  "org",
  "preview",
  "privacy",
  "render",
  "s",
  "signin",
  "stop-new-email",
  "support",
  "terms",
  "tex",
  "text",
  "texts",
  "vault",
  "waitlist",
  "welcome",
  "workspace",
  // The edge's.
  "_expo",
  "api",
  "og",
]);

/**
 * The page a clean address names — `/pricing` for `["pricing"]` — or `null`
 * when the address is somebody's website (`/@handle`) or one of the app's
 * own screens. Whether the site has that page is the shell's to say: it knows
 * the pages, and an address it does not have gets its own "Nothing here".
 */
export function homePagePath(segments: readonly string[]): string | null {
  const parts = segments.filter((segment) => segment !== "");
  const first = parts[0];
  if (first === undefined || first.startsWith("@") || first.startsWith("+")) return null;
  if (APP_SEGMENTS.has(first.toLowerCase())) return null;
  return `/${parts.join("/")}`;
}

/**
 * Where a clean page address goes: the homepage, on that page.
 *
 * A redirect to `/?page=` rather than drawing the homepage at `/pricing`, so a
 * visit is one homepage however it arrived — moving to another page is a
 * change of `?page=` on the same screen, and what the visitor typed into this
 * tab's notes is not dropped by a second copy of the screen mounting. Web
 * only: on a phone app `/` is the console, and a page of the website is not
 * somewhere it goes.
 */
export function homeRedirect(
  segments: readonly string[],
  web: boolean,
): { pathname: "/"; params: { page: string } } | null {
  if (!web) return null;
  const route = homePagePath(segments);
  return route === null ? null : { pathname: "/", params: { page: pageParam(route) } };
}

/**
 * The address a page is linked by: `/pricing`, and `/` for the home page.
 *
 * A page whose first segment is one of the app's own (a site page called
 * `login`) keeps `/?page=login`, since `/login` would open sign-in.
 */
export function pageHref(routePath: string): string {
  // A link to the home page is a link to the front door.
  if (routePath === "/") return "/";
  const page = pageParam(routePath);
  return homePagePath(page.split("/")) === null
    ? `/?page=${encodeURIComponent(page)}`
    : `/${page.split("/").map(encodeURIComponent).join("/")}`;
}

/**
 * The `?page=` the website's own home page is written as. `/` with no
 * `?page=` is landing page a (Dev2, 2026-10-09; `features/landing`), so the
 * home page of the site, drawn in the console's frame, needs an address of its
 * own. `index` cannot be another page's: `index.md` is the home page.
 */
export const HOME_PAGE_PARAM = "index";

/** The `?page=` a route path is written as in the address bar. */
export function pageParam(routePath: string): string {
  return routePath === "/" ? HOME_PAGE_PARAM : routePath.slice(1);
}

/** The route path a `?page=` names. */
export function routeFromParam(param: string | string[] | undefined): string {
  const value = Array.isArray(param) ? param[0] : param;
  if (value === undefined || value === "") return "/";
  const trimmed = value.replace(/^\/+/, "").replace(/\/+$/, "");
  return trimmed === "" || trimmed === HOME_PAGE_PARAM ? "/" : `/${trimmed}`;
}
