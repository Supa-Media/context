/**
 * People on the org's pages are named by their `@handle` (Dev2, Dec 16, 2026: "humans should have their handle used
 * here"). A position note keeps a person as their account id (`actor:`), which nobody can read; the workspace's
 * members say which handle each account has (`people.ts`).
 */
import { useMemo } from "react";
import { useOptionalConsoleData } from "../../ConsoleDataContext";
import { peopleNames } from "./people";
import { selectedContext } from "../../types";

/** The open workspace's members, as account id to `@handle`. Empty outside the console. */
export function usePeopleNames(): ReadonlyMap<string, string> {
  const members = useOptionalConsoleData()?.members.members;
  return useMemo(() => peopleNames(members ?? []), [members]);
}

/** The open workspace's name and `@handle`, for the office's wall board. */
export function usePlace(): { name: string; handle: string } {
  const data = useOptionalConsoleData();
  const current = data === null ? null : selectedContext(data);
  return useMemo(() => ({ name: current?.displayName ?? "Our office", handle: current ? `@${current.slug}` : "" }), [current]);
}
