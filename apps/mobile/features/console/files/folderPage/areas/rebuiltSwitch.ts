/** The switch for the rebuilt Areas pages, apart from what it draws: a first load asks it. */
import { useFlagOrDefaultWhereConnected } from "../../../../flags/useFlag";

export const REBUILT_AREAS_FLAG = "areas.rebuilt-pages";

/** For a fixture or a test: which version is drawn, whatever the switch says. */
export const rebuiltAreas: { forced: boolean | null } = { forced: null };

export function useRebuiltAreas(): boolean {
  const on = useFlagOrDefaultWhereConnected(REBUILT_AREAS_FLAG);
  return rebuiltAreas.forced ?? on;
}
