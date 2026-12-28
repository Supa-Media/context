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
import type { Anchor } from "../../design/components/popoverPlacement";
import type { FileBrowser } from "./browser";
import type { NoteLinkOpen } from "./noteLinks";
import { baseName, displayName, isMarkdown, joinPath } from "./paths";
import { planLinkedNote } from "./linkedNote";
import { findEntry } from "./tree";
import { useNoteUx } from "./useNoteUx";

export interface LinkedNote {
  /**
   * A link's target was pressed and this screen has no note for it. Absent
   * where this person can't add notes, or the flag is off: a link that finds
   * nothing then does what it always did.
   */
  press?: (target: string, anchor?: string, at?: Anchor) => void;
  /** The Not found page's Create, for the address nothing was found at. Absent where `press` is. */
  create?: (path: string, at?: Anchor) => void;
  /** Several notes have the name: ask which, at what was pressed. */
  asked: { name: string; paths: string[]; at?: Anchor } | null;
  pick: (path: string) => void;
  dismiss: () => void;
}

interface Screen {
  files: FileBrowser;
  from: string | null;
  follow?: (path: string, mode: NoteLinkOpen, anchor?: string) => void;
  onSearch?: (words: string) => void;
  ask: (asked: LinkedNote["asked"]) => void;
}

/**
 * The screen showing now. A note's address is its name, so opening a note, or
 * renaming the open one, mounts a new screen: an answer that arrives after that
 * belongs to this one, and the screen that was pressed can't tell it has gone.
 * Null where no note is showing, in settings say, and the answer is dropped.
 */
let showing: { current: Screen } | null = null;
/** An open picker whose screen went, for the next screen if it has the same note. */
let carried: { asked: LinkedNote["asked"]; was: Screen } | null = null;

/** The same note, by the same name or by the one it has just been given: a new note takes its title's name seconds later. */
function sameNote(was: Pick<Screen, "files" | "from">, now: Pick<Screen, "files" | "from">): boolean {
  if (was.files.contextId !== now.files.contextId) return false;
  const renamed = now.files.renamed;
  return was.from === now.from || (renamed != null && renamed.from === was.from && renamed.to === now.from);
}

/**
 * The screen to answer a press on, or null for somebody who has moved on. The
 * selection is asked too: while the next note loads, the editor still has the last one.
 */
function stillOn(start: Screen): (Screen & { from: string }) | null {
  const now = showing?.current;
  if (now === undefined || now.from === null || !sameNote(start, now)) return null;
  const selected = now.files.selectedPath;
  return selected === null || selected === now.from ? { ...now, from: now.from } : null;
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
  const on = useNoteUx();
  const [asked, setAsked] = useState<LinkedNote["asked"]>(null);
  const latest = useRef<Screen>({ files, from, follow, onSearch, ask: setAsked });
  latest.current = { files, from, follow, onSearch, ask: setAsked };
  /** The names being looked up or made: a second press is the first one's. */
  const asking = useRef(new Set<string>());
  const shown = useRef(asked);
  shown.current = asked;
  useEffect(() => {
    showing = latest;
    if (carried !== null && sameNote(carried.was, latest.current)) setAsked(carried.asked);
    carried = null;
    return () => {
      if (showing === latest) showing = null;
      carried = shown.current === null ? null : { asked: shown.current, was: latest.current };
    };
  }, []);
  const before = useRef(latest.current);
  useEffect(() => {
    if (!sameNote(before.current, latest.current)) setAsked(null);
    before.current = latest.current;
  }, [from, files.contextId]);

  const go = useCallback((path: string, anchor?: string) => {
    const now = showing?.current;
    if (now === undefined) return;
    if (now.follow !== undefined) now.follow(path, "foreground", anchor);
    else now.files.select(path);
  }, []);

  const ask = useCallback(
    (target: string, { anchor, at, anywhere }: { anchor?: string; at?: Anchor; anywhere?: boolean }) => {
      const start = latest.current;
      const { readNotePaths, createLinkedNote } = start.files;
      if (start.from === null || readNotePaths === undefined || createLinkedNote === undefined) return;
      const key = looseName(target);
      if (asking.current.has(key)) return;
      asking.current.add(key);
      showing = latest;
      void (async () => {
        const paths = await readNotePaths();
        // Somebody who has moved on is not brought back, and nothing is made behind them.
        const now = stillOn(start);
        if (now === null) return;
        if (paths === null) {
          const name = displayName(baseName(target.trim()));
          now.files.say(`Couldn't check whether ${name} already exists, so it was not made.`);
          now.onSearch?.(name);
          return;
        }
        const plan = planLinkedNote({
          target,
          from: now.from,
          paths,
          anywhere,
          hasFolder: (folder) => now.files.listings[folder] !== undefined || findEntry(now.files.listings, folder)?.kind === "folder",
        });
        if (plan.kind === "open") go(plan.path, anchor);
        else if (plan.kind === "pick") now.ask({ name: plan.name, paths: plan.paths, at });
        else if (plan.kind === "refuse") now.files.say(plan.message);
        else {
          // Before making a note, ask the server what is at that path: an address a move forwarded — an old
          // `.page.md` name, or any note renamed before its links were rewritten — opens at its new path, the way
          // `useOpenNote.ts` opens one. Only the server's own `FILE_NOT_FOUND` is an absent note; a check that
          // failed or timed out is not read as absent, so it never writes an empty note at an old link's path.
          const candidate = joinPath(plan.folder, plan.name);
          const probe = typeof now.files.probeNotePath === "function" ? await now.files.probeNotePath(candidate) : null;
          if (stillOn(start) === null) return;
          if (probe?.kind === "found") {
            go(probe.path, anchor);
            return;
          }
          if (probe?.kind === "failed") {
            const name = displayName(baseName(candidate));
            now.files.say(`Couldn't check whether ${name} already exists, so it was not made.`);
            now.onSearch?.(name);
            return;
          }
          await now.files.createLinkedNote?.(plan.folder, plan.name, (path) => {
            if (stillOn(start) !== null) go(path);
          });
        }
      })().finally(() => asking.current.delete(key));
    },
    [go],
  );

  const press = useCallback((target: string, anchor?: string, at?: Anchor) => ask(target, { anchor, at }), [ask]);
  // Rooted, so an address at the top of the workspace is not read as a bare name.
  const create = useCallback((path: string, at?: Anchor) => ask(`/${path}`, { at, anywhere: true }), [ask]);

  const usable = on && allowed && files.readNotePaths !== undefined && files.createLinkedNote !== undefined;
  return {
    ...(usable ? { press, create } : {}),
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
