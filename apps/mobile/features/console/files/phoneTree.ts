import type { TreeRow } from "./tree";

/** The two decisions in a phone's file tree (`phoneShell/PhoneFiles.tsx`), kept pure so they can be tested. */

/** The folders to open so the note on screen is a row, not a collapsed branch. */
export function foldersToReveal(selectedPath: string | null, expanded: ReadonlySet<string>): string[] {
  if (selectedPath === null) return [];
  const folders: string[] = [];
  for (let at = selectedPath; at.includes("/"); ) {
    at = at.slice(0, at.lastIndexOf("/"));
    if (!expanded.has(at)) folders.unshift(at);
  }
  return folders;
}

/** What a tap on a row does: open the note, or fold a folder. */
export function treeRowTap(row: Pick<TreeRow, "kind" | "path">): "open" | "toggle" | null {
  if (row.kind === "file") return "open";
  if (row.kind === "folder") return "toggle";
  return null;
}
