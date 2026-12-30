import type { ReactNode } from "react";
import { Dialog, type DialogAnchor } from "../../design/components/Dialog";

export { ANCHORED_HEIGHT, ANCHORED_WIDTH, placeAnchored, type DialogAnchor } from "../../design/components/Dialog";

/**
 * The console's dialog frame, now the shared `Dialog` (Standardized UI step
 * 3). Kept under its old name so `Dialogs.tsx`, `NewFolderForm` and the rest
 * read unchanged; new code imports `Dialog` from the design kit.
 */
export function Shell(props: {
  title: string;
  describedBy?: string;
  children: ReactNode;
  onClose: () => void;
  sheet?: boolean;
  anchor?: DialogAnchor;
  width?: number;
  closable?: boolean;
}) {
  return <Dialog {...props} />;
}
