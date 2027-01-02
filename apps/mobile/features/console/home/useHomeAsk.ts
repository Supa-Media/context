import { useMemo } from "react";
import type { DeviceNames } from "../../offline/deviceNames";
import type { FolderListing } from "../files/types";
import type { HomeAsk } from "./deviceHome";
import type { HomePin, HomeRecent } from "./homeModel";
import { inboxPaths, type InboxActivity } from "./inboxModel";

export interface HomeQuestion extends HomeAsk {
  names: DeviceNames | undefined;
  /** The question, as a word: the same one is not asked again. */
  key: string;
}

const NONE: readonly never[] = [];

/** What a phone's pages need of its copy: the notes they name, and the folders on screen. */
export function useHomeAsk({
  names,
  listings,
  places,
  entries = NONE,
  tagged = false,
  held,
}: {
  names: DeviceNames | undefined;
  listings?: Readonly<Record<string, FolderListing | undefined>>;
  places?: { pins: readonly HomePin[]; recents: readonly HomeRecent[] | null };
  entries?: readonly InboxActivity[];
  tagged?: boolean;
  held?: string;
}): HomeQuestion {
  const pins = places?.pins ?? NONE;
  const recents = places?.recents ?? NONE;
  const paths = useMemo(() => inboxPaths(pins, recents, entries), [pins, recents, entries]);
  const folders = Object.keys(listings ?? {}).sort().join("\n");
  const key = useMemo(() => JSON.stringify([paths, folders, tagged, held ?? null]), [paths, folders, tagged, held]);
  return useMemo(
    () => ({
      names, key, paths, tagged,
      // The top's own notes are in every page's, and the top is "" here.
      folders: [...new Set(["", ...folders.split("\n")])],
      ...(held === undefined ? {} : { held }),
    }),
    [names, key, paths, folders, tagged, held],
  );
}
