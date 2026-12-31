import { useCallback, useMemo } from "react";
import { deviceCode } from "../device/deviceCodeEntry";
import type { Directory, MacAccess } from "../device/macSharing";
import type { GrantWrite } from "../shareDialog/grants";
import type { FileBrowserOptions } from "./types";
import type { RunOperationValues } from "./useRunOperation";

/** Sharing a place in a workspace on a Mac (`device/macSharing.ts`), for the owner the share dialog is drawn for. */
export interface MacSharingDoor {
  workspace: string;
  read: (path: string) => Promise<MacAccess>;
  /** Answers once it lands: null, or a sentence to show. */
  save: (path: string, write: GrantWrite, expected: number, directory: Directory) => Promise<string | null>;
}

type MacSharingDeps = { options: FileBrowserOptions } & Pick<RunOperationValues, "run">;

export function useMacSharing({ options, run }: MacSharingDeps): { macSharing: MacSharingDoor | undefined } {
  const { device, isOwner, workspaceId } = options;
  const sharing = useMemo(
    () => (device === undefined || isOwner !== true || workspaceId === null ? undefined : async () => {
      const code = await deviceCode();
      return { ...code.macSharing(workspaceId, device), code };
    }),
    [device, isOwner, workspaceId],
  );
  const save = useCallback(
    async (path: string, write: GrantWrite, expected: number, directory: Directory) => {
      let said: string | null = "That didn’t save. Check your connection and try again.";
      // Through `run`, so the tree draws who reads it now. What went wrong is said in the dialog, never behind it.
      await run(async () => {
        const at = await sharing!();
        said = await at.code.saveList(at, path, write, expected, directory);
        return said === null ? { touched: [path], cascadeFrom: path } : { touched: [] };
      }, undefined, undefined, { doing: "share" });
      return said;
    },
    [run, sharing],
  );
  return useMemo(() => ({ macSharing: sharing === undefined ? undefined : { workspace: workspaceId!, read: async (path: string) => (await sharing()).read(path), save } }), [save, sharing, workspaceId]);
}
