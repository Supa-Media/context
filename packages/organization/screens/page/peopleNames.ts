import { useMemo } from "react";
import { selectedContext, useOptionalConsoleData } from "@context/organization/host/places";

/** The open workspace's name and `@handle`, for the office's wall board. */
export function usePlace(): { name: string; handle: string } {
  const data = useOptionalConsoleData();
  const current = data === null ? null : selectedContext(data);
  return useMemo(() => ({ name: current?.displayName ?? "Our office", handle: current ? `@${current.slug}` : "" }), [current]);
}
