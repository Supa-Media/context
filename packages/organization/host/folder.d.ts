import type { ReactNode } from "react";
import type { FileEntry, FolderListSource } from "./notes";

/** Organization passes the listing cache straight back to the chart reader. */
export type Listings = object;

export interface FolderPageHost {
  readonly workspaceId: string;
  readonly me?: readonly string[];
  readonly source: FolderListSource;
}

/** Open a bot's panel with the host that came with this workspace. */
interface BotPanel {
  FolderPage(props: {
    folder: string;
    rows: readonly FileEntry[];
    host: FolderPageHost | undefined;
    fallbackTitle: string;
    compact: boolean;
    rule: ReactNode;
    files: ReactNode;
    onSelect: (path: string) => void;
    bare?: boolean;
  }): ReactNode;
}
export const FolderPage: BotPanel["FolderPage"];
