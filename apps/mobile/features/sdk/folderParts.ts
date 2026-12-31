/** The console's side of `@context/sdk/folder/parts`: the folder page's own rows and faces (`folder.ts`). */
import { useCardDrag, useColumnDrop, useRowDrop } from "../console/files/folderPage/boardDrag";
import { OwnerFace } from "../console/files/folderPage/Glyphs";
import { GroupHead } from "../console/files/folderPage/GroupHead";
import { faceFor } from "../console/files/folderPage/taskFace";
import { FolderRow } from "../console/files/FolderRow";

export { faceFor, FolderRow, GroupHead, OwnerFace, useCardDrag, useColumnDrop, useRowDrop };

type Fits<Host extends Contract, Contract> = Host;
/** Everything the SDK declares, supplied and of a type that fits. */
export type HostFolderParts = Fits<typeof import("./folderParts"), typeof import("@context/sdk/folder/parts")>;
