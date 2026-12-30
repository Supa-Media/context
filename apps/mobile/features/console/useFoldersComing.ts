import { useRef } from "react";
import type { FolderListing } from "./files/types";

/**
 * Whether a new workspace's folders are still on their way to the screen: being
 * written, or written and the root not read again yet. The root read while they
 * were being written is empty, so until the next one arrives, "Empty" and "Add
 * the five main folders?" would both contradict "Your folders are ready".
 */
export function useFoldersComing(writing: boolean, root: FolderListing | undefined): boolean {
  const readBefore = useRef<FolderListing | undefined>(undefined);
  if (writing) readBefore.current = root;
  return writing || (root !== undefined && root === readBefore.current);
}
