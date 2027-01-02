import type { FolderListSource } from "@context/sdk/folder";
import type { ReactNode } from "react";

/** The bot panel passes the folder source back to the installed project checks. */
interface Checks {
  AppChecks(props: { source: FolderListSource; folder: string; holder: string }): ReactNode;
}
export const AppChecks: Checks["AppChecks"];
