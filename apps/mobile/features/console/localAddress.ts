/**
 * Where a local workspace's note sits in the address: after the `#`, which a browser never sends (SUPA-544).
 *
 * `/console/@cabin?note=private/plan.md` is asked of the web server word for word on every reload, and the Mac app's
 * window loads that same site. For a workspace kept on a Mac the name must not leave it, so its address is
 * `/console/@cabin#note=private/plan.md`: still an entry for the back button, still a link that opens the note.
 */
let localSlugs: ReadonlySet<string> = new Set();

/** Told each time the list of workspaces is read, before anything below it writes an address. */
export function knowLocalSlugs(contexts: readonly { slug: string; hosting?: "local" }[]): void {
  localSlugs = new Set(contexts.flatMap(({ slug, hosting }) => (hosting === "local" ? [slug.toLowerCase()] : [])));
}

export const isLocalSlug = (slug: string): boolean => localSlugs.has(slug.replace(/^@/, "").toLowerCase());

const NOTE = "note=";

/** The fragment naming `target` (a path, with its message anchor when it has one), without the `#`. */
export const noteFragment = (target: string): string => `${NOTE}${encodeURIComponent(target)}`;

/** What a fragment names, as the router hands it over (already decoded), or `undefined` for any other fragment. */
export function noteInFragment(fragment: string | string[] | undefined): string | undefined {
  return typeof fragment === "string" && fragment.startsWith(NOTE) ? fragment.slice(NOTE.length) : undefined;
}
