/**
 * The app takes a folder's place only after the reader's own notes say it is an area. Shared workspaces only, as the folder
 * page beneath is. An area's notes, routines, owner and mail stay on that folder page, one press from the area.
 */
import { useState, type ComponentType } from "react";
import { View } from "react-native";
import { extensionOf } from "@context/shared/src/fileKinds.cjs";
import { lazyView } from "../../../../../app/lazyView";
import { useAreasOn } from "../../../../plugins/areasOn";
import type { Listings } from "../../../data/useDataWorkspace";
import { areasFolderNow } from "../../../jobIcons/jobFoldersNow";
import { parentPath } from "../../../paths";
import { workspaceViewsNow } from "../../../workspaceViewsNow";
import { useFolderNotes, type FolderPageHost } from "../../useFolderPage";
import { areaTree } from "../seat";
import { flatSeats } from "./flatSeats";
import type { WorkspaceAreasProps } from "./WorkspaceAreas";

type Given = Pick<WorkspaceAreasProps, "listings" | "isOwner" | "onSelect" | "submit"> & { host?: FolderPageHost | undefined; selected: string | null };

/** Loaded with the note and folder views where the build splits, so a first load that opens no area carries none of it. */
const WorkspaceAreas: ComponentType<WorkspaceAreasProps> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../../../workspaceViews").then((m) => m.WorkspaceAreas), Waiting, () => workspaceViewsNow()?.WorkspaceAreas ?? null)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require("./WorkspaceAreas") as typeof import("./WorkspaceAreas")).WorkspaceAreas;

function Waiting() {
  return <View testID="areas-app-loading" />;
}

function candidate(path: string | null, root: string, listings: Listings) {
  if (!root || !path) return false;
  if (path === root) return true;
  if (!path.startsWith(root + "/")) return false;
  const entry = listings.listingOf(parentPath(path))?.entries.find((item) => item.path === path);
  return entry ? entry.kind === "folder" : extensionOf(path) === "";
}

export function useAreasAppSlot(compact: boolean, { host, listings, selected, isOwner = false, onSelect, submit }: Given) {
  const enabled = useAreasOn();
  const root = areasFolderNow();
  const [asFolder, setAsFolder] = useState<{ workspaceId: string; path: string } | null>(null);
  const ours = candidate(selected, root, listings);
  // A note opened from it comes back to it; there is no host while a note is open. Opening another area, or leaving, ends it.
  const same = asFolder !== null && asFolder.path === selected && (!host || host.workspaceId === asFolder.workspaceId);
  const inside = asFolder !== null && !ours && selected?.startsWith(`${asFolder.path}/`) === true;
  if (asFolder !== null && !same && !inside) setAsFolder(null);
  const active = enabled === true && host && host.personal !== true && !same && ours ? host : undefined;
  const page = useFolderNotes(active, root);
  const notes = page.notes;
  if (!active || !selected || page.failed) return null;
  if (!page.settled || !notes) return <Waiting />;
  if (selected !== root && !flatSeats(areaTree(root, root, notes)).some((seat) => seat.folder === selected)) return null;

  const key = [active.workspaceId, active.source.tabKey, active.botOwnerHandle, page.canEdit, root].join("\n");
  return (
    <WorkspaceAreas key={key} compact={compact} host={active} listings={listings} selected={selected}
      isOwner={isOwner} root={root} loaded={notes} onSelect={onSelect} onFolder={() => setAsFolder({ workspaceId: active.workspaceId, path: selected })} submit={submit} />
  );
}
