import { useMemo } from "react";
import { deviceLooksLater } from "../device/deviceCodeEntry";
import type { DeviceLooks } from "../device/deviceFiles";
import type { FileBrowserOptions } from "./types";

/** Where a workspace kept on somebody's computer has its order, Sort settings and icons; `null` for one in the cloud. */
export function useDeviceLooks({ device, isOwner, workspaceId }: FileBrowserOptions): DeviceLooks | null {
  return useMemo(
    () => (device === undefined || workspaceId === null ? null : deviceLooksLater(workspaceId, device, isOwner === true)),
    [device, isOwner, workspaceId],
  );
}
