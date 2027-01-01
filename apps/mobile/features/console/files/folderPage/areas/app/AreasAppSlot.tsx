/** The app takes a folder's place only after the reader's own notes say it is an area. */
import { useMemo } from "react";
import { View } from "react-native";
import { extensionOf } from "@context/shared/src/fileKinds.cjs";
import { useAreasOn } from "../../../../plugins/areasOn";
import type { Listings } from "../../../data/useDataWorkspace";
import type { FormOutcome, FormSubmission } from "../../../formBlock";
import { areasFolderNow } from "../../../jobIcons/jobFoldersNow";
import type { ListNote } from "../../../listBlock/model";
import { parentPath } from "../../../paths";
import { useFolderNotes, type FolderPageHost } from "../../useFolderPage";
import { useRebuiltAreas } from "../rebuiltAreas";
import { areaTree } from "../seat";
import { flatSeats } from "./areasModel";
import { AreasAppPage } from "./AreasAppPage";

interface Given {
  host?: FolderPageHost | undefined;
  listings: Listings;
  selected: string | null;
  /** Some check-ins take answers from owners only. */
  isOwner?: boolean;
  onSelect: (path: string) => void;
  submit: (submission: FormSubmission, at?: string) => Promise<FormOutcome>;
}

function candidate(path: string | null, root: string, listings: Listings) {
  if (!root || !path) return false;
  if (path === root) return true;
  if (!path.startsWith(root + "/")) return false;
  const entry = listings.listingOf(parentPath(path))?.entries.find((item) => item.path === path);
  return entry ? entry.kind === "folder" : extensionOf(path) === "";
}

export function useAreasAppSlot(compact: boolean, { host, listings, selected, isOwner = false, onSelect, submit }: Given) {
  const rebuilt = useRebuiltAreas();
  const enabled = useAreasOn();
  const root = areasFolderNow();
  const active = rebuilt && enabled === true && host && candidate(selected, root, listings) ? host : undefined;
  const page = useFolderNotes(active, root);
  const notes = page.notes;
  if (!active || !selected || page.failed) return null;
  if (!page.settled || !notes) return <View testID="areas-app-loading" />;
  if (selected !== root && !flatSeats(areaTree(root, root, notes)).some((seat) => seat.folder === selected)) return null;

  const key = [active.workspaceId, active.source.tabKey, active.botOwnerHandle, page.canEdit, root].join("\n");
  return (
    <WorkspaceAreas key={key} compact={compact} host={active} listings={listings} selected={selected}
      isOwner={isOwner} root={root} loaded={notes} onSelect={onSelect} submit={submit} />
  );
}

interface WorkspaceProps extends Given {
  compact: boolean;
  host: FolderPageHost;
  root: string;
  loaded: readonly ListNote[];
  selected: string;
}

// Keep pending property changes with their writer, even if the same path opens in another workspace.
// Supplying the slot’s settled read avoids a second fetch and subscription.
function WorkspaceAreas({ compact, isOwner = false, host, listings, selected, root, loaded, onSelect, submit }: WorkspaceProps) {
  const page = useFolderNotes(host, root, loaded);
  const notes = page.notes ?? loaded;
  const tree = useMemo(() => areaTree(root, root, notes), [root, notes]);
  const seats = useMemo(() => flatSeats(tree), [tree]);
  return (
    <AreasAppPage compact={compact} isOwner={isOwner} host={host} listings={listings} selected={selected}
      tree={tree} seats={seats} notes={notes} canEdit={page.canEdit} chooseMany={page.chooseMany}
      onSelect={onSelect} submit={submit} />
  );
}
