/** One workspace's Areas app over its own notes. It loads with the folder page, the first time an area is opened. */
import { useMemo } from "react";
import type { Listings } from "../../../data/useDataWorkspace";
import type { FormOutcome, FormSubmission } from "../../../formBlock";
import type { ListNote } from "../../../listBlock/model";
import { useFolderNotes, type FolderPageHost } from "../../useFolderPage";
import { areaTree } from "../seat";
import { AreasAppPage } from "./AreasAppPage";
import { flatSeats } from "./flatSeats";

export interface WorkspaceAreasProps {
  compact: boolean;
  host: FolderPageHost;
  listings: Listings;
  root: string;
  loaded: readonly ListNote[];
  selected: string;
  /** Some check-ins take answers from owners only. */
  isOwner?: boolean;
  onSelect: (path: string) => void;
  /** Shows the open area as its folder: its notes, routines, owner and mail. */
  onFolder: () => void;
  submit: (submission: FormSubmission, at?: string) => Promise<FormOutcome>;
}

// Keep pending property changes with their writer, even if the same path opens in another workspace.
// Supplying the slot’s settled read avoids a second fetch and subscription.
export function WorkspaceAreas({ compact, isOwner = false, host, listings, selected, root, loaded, onSelect, onFolder, submit }: WorkspaceAreasProps) {
  const page = useFolderNotes(host, root, loaded);
  const notes = page.notes ?? loaded;
  const tree = useMemo(() => areaTree(root, root, notes), [root, notes]);
  const seats = useMemo(() => flatSeats(tree), [tree]);
  return (
    <AreasAppPage compact={compact} isOwner={isOwner} host={host} listings={listings} selected={selected}
      tree={tree} seats={seats} notes={notes} canEdit={page.canEdit} chooseMany={page.chooseMany}
      onSelect={onSelect} onFolder={onFolder} submit={submit} />
  );
}
