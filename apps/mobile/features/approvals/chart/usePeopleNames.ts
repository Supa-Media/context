import { useMemo } from "react";
import { useOptionalConsoleData } from "../../console/ConsoleDataContext";
import { peopleNames } from "./people";

/** The open workspace's members, as account id to `@handle`. Empty outside the console. */
export function usePeopleNames(): ReadonlyMap<string, string> {
  const members = useOptionalConsoleData()?.members.members;
  return useMemo(() => peopleNames(members ?? []), [members]);
}
