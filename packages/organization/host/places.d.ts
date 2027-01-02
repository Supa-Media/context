export { areasFolderNow, baseName } from "@context/sdk/folder";
export { toFileError } from "./settings";

export const ABOUT_NOTE: string;
export function folderLabel(folder: string): string;
export function projectsFolderNow(): string;
export function useAreasOn(): boolean | "pending";
/** Whether Bots is on here. Off, every bot is paused and none has a page. */
export function useBotsOn(): boolean;
export function useMailRoute(): { openHome(): void } | undefined;

interface WorkspaceData {
  readonly demo: boolean;
}
export function useOptionalConsoleData(): WorkspaceData | null;

/** Both lookups take back the data returned by useOptionalConsoleData. */
interface Workspaces {
  selectedContext(data: WorkspaceData): { displayName: string; slug: string } | null;
  cloudContext(data: WorkspaceData): { id: string; slug: string } | null;
}
export const selectedContext: Workspaces["selectedContext"];
export const cloudContext: Workspaces["cloudContext"];
