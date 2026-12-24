/**
 * Pressing a link to a note that isn't there makes it: the asking, the making
 * and the opening, for the editor's links and the Not found page alike.
 * What to do is `planLinkedNote`'s.
 *
 * Always the server's list, read for the press (`readNotePaths`), and then a
 * create that refuses an existing file. The second is what a race or a note
 * this person can't see runs into, and it is answered by opening the path.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { looseName } from "@context/shared/src/links";
import { useFlagWhereConnected } from "../../flags/useFlag";
import type { FileBrowser } from "./browser";
import type { LinkRect } from "./linkRect";
import type { NoteLinkOpen } from "./noteLinks";
import { NOTE_UX_FLAG } from "./noteUx";
import { baseName, displayName, isMarkdown } from "./paths";
import { planLinkedNote } from "./linkedNote";
import { findEntry } from "./tree";

export interface LinkedNote {
  /**
   * A link's target was pressed and this screen has no note for it. Absent
   * where this person can't add notes, or the flag is off: a link that finds
   * nothing then does what it always did.
   */
  press?: (target: string, anchor?: string, at?: LinkRect) => void;
  /** Several notes have the name: ask which, at the link that was pressed. */
  asked: { name: string; paths: string[]; at?: LinkRect } | null;
  pick: (path: string) => void;
  dismiss: () => void;
}

export function useLinkedNote({
  files,
  from,
  follow,
  onSearch,
  allowed,
}: {
  files: FileBrowser;
  /** The note the links are in, or the address nothing was found at. */
  from: string | null;
  follow?: (path: string, mode: NoteLinkOpen, anchor?: string) => void;
  onSearch?: (words: string) => void;
  /** This person may add notes from here. */
  allowed: boolean;
}): LinkedNote {
  const on = useFlagWhereConnected(NOTE_UX_FLAG);
  const latest = useRef({ files, from, follow, onSearch });
  latest.current = { files, from, follow, onSearch };
  /** The names being looked up or made: a second press is the first one's. */
  const asking = useRef(new Set<string>());
  const [asked, setAsked] = useState<LinkedNote["asked"]>(null);
  useEffect(() => setAsked(null), [from]);

  const go = useCallback((path: string, anchor?: string) => {
    const now = latest.current;
    if (now.follow !== undefined) now.follow(path, "foreground", anchor);
    else now.files.select(path);
  }, []);

  const press = useCallback(
    (target: string, anchor?: string, at?: LinkRect) => {
      const start = latest.current;
      const { readNotePaths, createLinkedNote } = start.files;
      if (start.from === null || readNotePaths === undefined || createLinkedNote === undefined) return;
      const key = looseName(target);
      if (asking.current.has(key)) return;
      asking.current.add(key);
      void (async () => {
        const paths = await readNotePaths();
        // Somebody who has moved on is not brought back, and nothing is made behind them.
        if (latest.current.from !== start.from) return;
        const now = latest.current;
        if (paths === null) {
          const name = displayName(baseName(target.trim()));
          now.files.say(`Couldn't check whether ${name} already exists, so it was not made.`);
          now.onSearch?.(name);
          return;
        }
        const plan = planLinkedNote({
          target,
          from: start.from!,
          paths,
          hasFolder: (folder) => now.files.listings[folder] !== undefined || findEntry(now.files.listings, folder)?.kind === "folder",
        });
        if (plan.kind === "open") go(plan.path, anchor);
        else if (plan.kind === "pick") setAsked({ name: plan.name, paths: plan.paths, at });
        else if (plan.kind === "refuse") now.files.say(plan.message);
        else await createLinkedNote(plan.folder, plan.name, (path) => go(path));
      })().finally(() => asking.current.delete(key));
    },
    [go],
  );

  const usable = on && allowed && files.readNotePaths !== undefined && files.createLinkedNote !== undefined;
  return {
    ...(usable ? { press } : {}),
    asked,
    pick: (path) => {
      setAsked(null);
      go(path);
    },
    dismiss: () => setAsked(null),
  };
}

/**
 * `follow`, with a link to a path this workspace's whole list doesn't hold
 * sent to `press` instead of to the Not found page. Only once that list has
 * arrived: before it, an unlisted path says nothing.
 */
export function followOrMake(
  follow: ((path: string, mode: NoteLinkOpen, anchor?: string) => void) | undefined,
  press: LinkedNote["press"],
  files: Pick<FileBrowser, "linkPaths" | "notePathsIndexed">,
): typeof follow {
  if (follow === undefined || press === undefined) return follow;
  return (path, mode, anchor) => {
    const missing = files.notePathsIndexed === true && files.linkPaths.length > 0 && isMarkdown(path) && !files.linkPaths.includes(path);
    // Rooted, so a note at the top of the workspace is not read as a bare name.
    if (missing && mode === "foreground" && path.includes("/")) press(path, anchor);
    else follow(path, mode, anchor);
  };
}
