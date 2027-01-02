import { placeIn } from "../../urls/folderAddresses";
import { mergeLinkPaths } from "./paths";

/**
 * `mergeLinkPaths`, kept between changes to the file list.
 *
 * Sorting every path of a large workspace took a tenth of a second on a fast
 * machine and ran whenever one note was saved anywhere in it. A saved note
 * keeps its name, so the last answer stands, as the same array; a note that
 * came or went is put in or taken out of it.
 */

type Listing = { entries: readonly { kind: string; path: string }[] };
type Listings = Readonly<Record<string, Listing | undefined>>;

interface Kept {
  listings: Listings;
  indexed: readonly string[] | null;
  paths: readonly string[];
}

const notesIn = (listing: Listing | undefined): Set<string> => {
  const notes = new Set<string>();
  for (const entry of listing?.entries ?? []) if (entry.kind === "file" && entry.path.endsWith(".md")) notes.add(entry.path);
  return notes;
};

/** More than this many changed folders is a new list, and sorting it once is quicker. */
const MANY = 50;

export function nextLinkPaths(before: Kept | null, listings: Listings, indexed: readonly string[] | null): Kept {
  const whole = (): Kept => {
    const paths = mergeLinkPaths(listings, indexed);
    const same = before !== null && before.paths.length === paths.length && paths.every((path, at) => path === before.paths[at]);
    return { listings, indexed, paths: same ? before.paths : paths };
  };
  if (before === null || before.indexed !== indexed) return whole();
  const changed: string[] = [];
  for (const folder of Object.keys(listings)) if (listings[folder] !== before.listings[folder]) changed.push(folder);
  for (const folder of Object.keys(before.listings)) if (!(folder in listings)) changed.push(folder);
  if (changed.length > MANY) return whole();

  const added: string[] = [];
  const gone: string[] = [];
  for (const folder of changed) {
    const was = notesIn(before.listings[folder]);
    const now = notesIn(listings[folder]);
    for (const path of now) if (!was.has(path)) added.push(path);
    for (const path of was) if (!now.has(path)) gone.push(path);
  }
  if (added.length === 0 && gone.length === 0) return { listings, indexed, paths: before.paths };

  // One that left a folder is still a note where the index, or another list, has it.
  const still = gone.length === 0 ? null : new Set(indexed ?? []);
  if (still !== null) for (const listing of Object.values(listings)) for (const path of notesIn(listing)) still.add(path);
  const paths = [...before.paths];
  for (const path of gone) {
    const at = placeIn(paths, path);
    if (!still!.has(path) && paths[at] === path) paths.splice(at, 1);
  }
  for (const path of added) {
    const at = placeIn(paths, path);
    if (paths[at] !== path) paths.splice(at, 0, path);
  }
  return { listings, indexed, paths };
}
