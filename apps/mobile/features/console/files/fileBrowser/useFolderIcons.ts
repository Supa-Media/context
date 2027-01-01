/**
 * The folder icons this console has been given, and the writes that change them.
 *
 * Part of `useFileBrowser`, and the first one: `useFileActions` wraps the four
 * folder-moving actions with `moved` and `removed`, so every move the console
 * makes (rename, move, undo, a batch, an offline replay) carries its icon along
 * on screen at once, without each caller knowing icons exist. The server does
 * the same to the bucket (`folderIcons.cjs`); this keeps the screen from waiting
 * on a second read to agree with it.
 *
 * Read once per workspace, not per listing: the icons are one small file, and
 * the rows that draw them are every folder in the tree. A failed read leaves
 * the map empty, and the rows show the plain folder icon.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { iconFor, iconMapOf, movedIcons, removedIcons, shownIcon, withIcon, type IconMap } from "../folderIcons";
import { setWorkspaceSort } from "../listingOrder";
import { isListingSort } from "@context/shared/src/listingSort.cjs";
import type { DrawnWith } from "../device/deviceFiles";
import { useDeviceLooks } from "./useDeviceLooks";
import { cloudWorkspace, type FileBrowserOptions } from "./types";

/** Suggestions kept for the session, oldest dropped first. */
const SUGGESTIONS_KEPT = 200;

export interface FolderIconsValues {
  /**
   * The emoji a folder or note was given, else a built-in folder's default,
   * else `null` (the plain folder icon, or nothing beside a note).
   */
  iconOf: (path: string) => string | null;
  /**
   * Give `path` an emoji, or remove its icon with `null`. Shows the new icon at
   * once and puts the old one back if the server refuses; rejects with the
   * server's error so the caller can say why.
   */
  setIcon: (path: string, icon: string | null) => Promise<void>;
  /** The emoji (or with `"context"`, the Context icon) the picker suggests for `path` from its name, or `null`. Never rejects. */
  suggestIcon: (path: string, set?: "context") => Promise<string | null>;
  /** A folder (or a note) moved from `from` to `to`: its icon goes with it. */
  moved: (from: string, to: string) => void;
  /** A folder is gone for good: its icon goes too. */
  removed: (path: string) => void;
  /** What the computer that keeps workspace `id` says it is drawn with. */
  looked: (id: string, looks: DrawnWith) => void;
}

export function useFolderIcons(options: FileBrowserOptions): FolderIconsValues {
  const workspaceId = cloudWorkspace(options) as Id<"workspaces"> | null;
  const here = useDeviceLooks(options);
  const listIcons = useAction(api.functions.folderIcons.list);
  const setIconAction = useAction(api.functions.folderIcons.set);
  const suggestAction = useAction(api.functions.folderIcons.suggest);

  const [icons, setIcons] = useState<IconMap>({});
  // The same map, readable synchronously by the writers below. `apply` is the
  // only place either one changes, so the two cannot disagree.
  const current = useRef<IconMap>({});
  // Bumped when the workspace changes. An answer from an older workspace is
  // dropped rather than drawn over the new one's folders.
  const scope = useRef(0);

  const apply = useCallback((next: IconMap) => {
    current.current = next;
    setIcons(next);
  }, []);

  useEffect(() => {
    const mine = ++scope.current;
    apply({});
    // One on somebody's computer says its own with each list of its top (`looked`).
    if (workspaceId === null) return;
    void (async () => {
      try {
        const list = await listIcons({ workspaceId });
        if (mine === scope.current) apply(iconMapOf(list));
      } catch {
        // No icons, so every folder draws the plain folder icon. Nothing to say about that.
      }
    })();
  }, [apply, listIcons, workspaceId, options.workspaceId]);

  const open = useRef(options);
  open.current = options;
  const looked = useCallback((id: string, looks: DrawnWith) => {
    if (open.current.device === undefined || open.current.workspaceId !== id) return;
    apply(iconMapOf(looks.icons));
    setWorkspaceSort(isListingSort(looks.sort) ? looks.sort : null);
  }, [apply]);

  const setIcon = useCallback(
    async (path: string, icon: string | null) => {
      if (workspaceId === null && here === null) return;
      const mine = scope.current;
      const before = iconFor(current.current, path);
      apply(withIcon(current.current, path, icon));
      try {
        if (here !== null) return await here.setIcon(path, icon);
        const answer = await setIconAction({ workspaceId: workspaceId!, path, icon });
        if (mine === scope.current) apply(iconMapOf(answer));
      } catch (error) {
        if (mine === scope.current) apply(withIcon(current.current, path, before));
        throw error;
      }
    },
    [apply, here, setIconAction, workspaceId],
  );

  const moved = useCallback(
    (from: string, to: string) => apply(movedIcons(current.current, from, to)),
    [apply],
  );

  const removed = useCallback((path: string) => apply(removedIcons(current.current, path)), [apply]);

  const iconOf = useCallback((path: string) => shownIcon(icons, path), [icons]);

  /*
    Each name's suggestion is asked once and kept for the session, so opening
    the picker again, or opening it after the pointer came over the icon
    (`onIconIntent`), shows the answer already there. A name with no answer is
    asked again next time, since an outage should not stick.
  */
  const asked = useRef(new Map<string, Promise<string | null>>());
  const suggestIcon = useCallback(
    (path: string, set?: "context"): Promise<string | null> => {
      if (workspaceId === null) return Promise.resolve(null);
      const key = `${workspaceId}\n${set ?? "emoji"}\n${path}`;
      const known = asked.current.get(key);
      if (known !== undefined) return known;
      const answer = suggestAction({ workspaceId, path, ...(set === undefined ? {} : { set }) }).then(
        (icon) => {
          if (icon === null) asked.current.delete(key);
          return icon;
        },
        () => {
          // A suggestion is a nicety: a refusal or an outage is simply none.
          asked.current.delete(key);
          return null;
        },
      );
      if (asked.current.size >= SUGGESTIONS_KEPT) {
        const oldest = asked.current.keys().next().value;
        if (oldest !== undefined) asked.current.delete(oldest);
      }
      asked.current.set(key, answer);
      return answer;
    },
    [suggestAction, workspaceId],
  );

  return { iconOf, setIcon, suggestIcon, moved, removed, looked };
}
