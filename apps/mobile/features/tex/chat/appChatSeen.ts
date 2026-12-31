/**
 * What the person has open in the console, as Tex sees it: the open note, the other tabs and a selection.
 *
 * Sent as `seen` on the `/tex/app-chat` send. The gateway checks it (`validSeen` in
 * Tex's `gateway/agent/screen.js`) and reads only the paths, so a note id here is the
 * path's tail: the console has no note ids. Nothing here is shown in the UI.
 */

import { useCallback, useEffect, useRef } from "react";
import { cloudIdOf } from "../../console/cloudId";

/**
 * A note as the route names it. `workspace` is "@slug"; `path` is relative and ends in `.md`, or `.csv` for a sheet. No note id: the console
 * holds paths, and `screen.js` reads a note by its path (D1, where the id is optional).
 */
export interface SeenNote {
  workspace: string;
  path: string;
}

/** The screen a send carries. Every part is optional; a send with none sends none. */
export interface SeenBody {
  note?: SeenNote;
  tabs?: SeenNote[];
  selection?: string;
}

/** The most other tabs a send carries. */
const MAX_TABS = 8;
/** The most of a selection a send carries: longer is dropped, not cut. */
const MAX_SELECTION = 2000;

/** A note Tex can read: Markdown, or a sheet (`.csv`). A picture or a PDF is a file, not a note, and is left out. */
function isNote(path: string): boolean {
  return /\.(md|csv)$/i.test(path);
}

function noteOf(workspace: string, path: string): SeenNote {
  return { workspace, path };
}

/**
 * The screen as a send carries it, or `null` when nothing remains.
 *
 * - The open note is the editor's path when it is a note (`.md`, or `.csv` for a sheet) and there is a slug.
 * - Tabs are the other note tabs, never the editor's own, the first eight.
 * - The selection is trimmed and kept only when it is 1 to 2000 characters.
 */
export function seenFrom(input: {
  slug: string | null;
  editorPath: string | null;
  tabPaths: readonly string[];
  selection: string | null;
}): SeenBody | null {
  const slug = input.slug?.trim() ?? "";
  if (slug === "") return null;
  const workspace = `@${slug}`;
  const editorPath = input.editorPath !== null && isNote(input.editorPath) ? input.editorPath : null;
  const tabs = input.tabPaths
    .filter((path) => isNote(path) && path !== input.editorPath)
    .slice(0, MAX_TABS)
    .map((path) => noteOf(workspace, path));
  const selection = input.selection?.trim() ?? "";
  const keptSelection = selection.length >= 1 && selection.length <= MAX_SELECTION ? selection : null;

  const seen: SeenBody = {
    ...(editorPath !== null ? { note: noteOf(workspace, editorPath) } : {}),
    ...(tabs.length > 0 ? { tabs } : {}),
    ...(keptSelection !== null ? { selection: keptSelection } : {}),
  };
  return Object.keys(seen).length > 0 ? seen : null;
}

/** The editor's element that a node sits in, or false. */
function inEditor(node: Node | null): boolean {
  const element = node instanceof Element ? node : (node?.parentElement ?? null);
  return element !== null && element.closest(".cm-editor") !== null;
}

/**
 * The text last highlighted in the note, read at send time.
 *
 * A selection inside the editor is remembered; collapsing it inside the editor clears it. A selection
 * anywhere else (clicking into the chat box, say) leaves the last one standing. Web only: on other
 * platforms the getter returns `null`. Opening another note (`notePath`) forgets it.
 */
export function useEditorSelection(notePath: string | null): () => string | null {
  const last = useRef<string | null>(null);

  // A highlight belongs to the note it was made in: opening another note forgets it.
  useEffect(() => {
    last.current = null;
  }, [notePath]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onChange = () => {
      const selection = document.getSelection();
      if (selection === null || !inEditor(selection.anchorNode)) return;
      if (selection.isCollapsed) {
        last.current = null;
        return;
      }
      last.current = selection.toString();
    };
    document.addEventListener("selectionchange", onChange);
    return () => document.removeEventListener("selectionchange", onChange);
  }, []);

  return useCallback(() => last.current, []);
}

/**
 * What the person has open, read at each send from the Tex chat (never shown):
 * the selected context's open note, its other tabs, and the last highlight in
 * the note.
 */
export function useTexSeen(
  data: { contexts: readonly { id: string; slug: string; hosting?: "local" }[]; selectedContextId: string | null; files: { editor: { path: string | null } } },
  tabPaths: () => readonly string[],
): () => SeenBody | null {
  const editorPath = data.files.editor.path;
  const getSelection = useEditorSelection(editorPath);
  const current = data.contexts.find((c) => c.id === data.selectedContextId);
  // A workspace on a Mac: its note names and words stay there, so the chat is told nothing is open.
  const slug = current === undefined || cloudIdOf(current) === null ? null : current.slug;
  return () => seenFrom({ slug, editorPath, tabPaths: tabPaths(), selection: getSelection() });
}
