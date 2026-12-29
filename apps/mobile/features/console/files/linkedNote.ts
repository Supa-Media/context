/**
 * What pressing a link to a note this screen can't find should do: open the
 * note the server has, ask which of several, make it, or say why not
 * (SUPA-341, UI guide call 10c: "Pressing one makes the note").
 *
 * Decided against the server's own list of notes, never the screen's. A faded
 * link only means the folders loaded here hold no such name, and a phone loads
 * almost none, so making a note from the screen's answer would copy a note
 * that is already there. Pure, so every refusal is tested without an editor.
 */

import { dirOf, indexByName, looseName, normalizeSegments, resolveLink, styleOf } from "@context/shared/src/links";
import { archiveFolderNow } from "./jobIcons/jobFoldersNow";
import { baseName, describeNameProblem, displayName, folderLabel, isMarkdown, joinPath } from "./paths";

export type LinkedNotePlan =
  | { kind: "open"; path: string }
  /** Several notes answer to the name and none is nearest: the person says which. */
  | { kind: "pick"; name: string; paths: string[] }
  | { kind: "make"; folder: string; name: string }
  | { kind: "refuse"; message: string };

/** A file that is not a note, by its ending: a link to one never makes a note. */
const NOT_A_NOTE = /\.(?:png|jpe?g|gif|webp|svg|heic|pdf|csv|xlsx?|docx?|pptx?|html?|mp[34]|m4a|mov|wav|zip)$/i;

/** A note's name without its ending; any other name as it is. */
const stem = (name: string): string => (isMarkdown(name) ? name.slice(0, -3) : name);

const refuse = (message: string): LinkedNotePlan => ({ kind: "refuse", message });

export function planLinkedNote({
  target,
  from,
  paths,
  hasFolder,
  anywhere = false,
}: {
  /** What the link names, as written and without its `#place`: `Romans 8`, `bible/romans-8`, `../romans-8`. */
  target: string;
  /** The note the link is in. */
  from: string;
  /** Every note the server lets this person see, read for this press. */
  paths: readonly string[];
  /** Whether a folder with no notes in it is known to exist. */
  hasFolder: (folder: string) => boolean;
  /**
   * The Not found page's Create: the name is looked for in every folder, though
   * the target is a path, and the path only says where a new note goes. One
   * note with the name is opened and several are asked about, nearest or not.
   */
  anywhere?: boolean;
}): LinkedNotePlan {
  const written = target.trim();
  if (NOT_A_NOTE.test(written)) return refuse("That link is to a file, not a note.");
  const style = styleOf(written);

  let folder: string;
  let name: string;
  if (style === "bare") {
    const byName = indexByName(paths, [archiveFolderNow()]);
    const found = resolveLink({ kind: "wiki", target: written }, from, byName);
    if (found !== null) return { kind: "open", path: found };
    folder = dirOf(from);
    name = written;
  } else {
    const base = style === "relative" ? dirOf(from).split("/") : [];
    const segments = normalizeSegments([...base, ...written.split("/")]);
    if (segments === null || segments.length === 0) return refuse("That link goes above the top of this workspace, so no note can be added there.");
    name = segments[segments.length - 1]!.trim();
    folder = segments.slice(0, -1).join("/");
  }

  const plain = stem(name).trim();
  const wanted = looseName(plain);
  const same = paths.filter(
    (path) => (anywhere || style === "bare" || dirOf(path) === folder) && isMarkdown(path) && looseName(stem(baseName(path))) === wanted,
  );
  const exact = joinPath(folder, `${plain}.md`);
  if (style !== "bare" && same.includes(exact)) return { kind: "open", path: exact };
  if (same.length === 1) return { kind: "open", path: same[0]! };
  if (same.length > 1) return { kind: "pick", name: plain, paths: same };

  const problem = describeNameProblem(plain === "" ? "" : `${plain}.md`);
  if (problem !== null) return refuse(problem);
  const hidden = folder.split("/").some((segment) => segment.startsWith("."));
  if (hidden) return refuse("Names starting with a dot are reserved for history and audit files.");
  // Never a folder on the way: a mistyped path would leave one behind.
  if (folder !== "" && !hasFolder(folder) && !paths.some((path) => path.startsWith(`${folder}/`))) {
    return refuse(`There is no folder called ${folderLabel(baseName(folder))} here, so ${displayName(plain)} was not made.`);
  }
  return { kind: "make", folder, name: `${plain}.md` };
}
