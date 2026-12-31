/**
 * One page of an app, drawn by its rebuilt version, and by the old one where the switch is turned off.
 * The old version, its line in `appViews.ts` and the switch go once every page is rebuilt (SUPA-542).
 */

import type { ReactNode } from "react";
import { useFlagOrDefaultWhereConnected } from "../../../../flags/useFlag";

export const REBUILT_PAGES_FLAG = "projects.rebuilt-pages";

/** For a fixture or a test: which version is drawn, whatever the switch says. */
export const rebuiltPages: { forced: boolean | null } = { forced: null };

type Page<P> = (props: P) => ReactNode;

export function eitherPage<P extends object>(Old: Page<P>, Rebuilt: Page<P>): Page<P> {
  return function EitherPage(props: P) {
    // On until the server says otherwise, so a slow start or an offline one doesn't draw the old page first.
    const on = useFlagOrDefaultWhereConnected(REBUILT_PAGES_FLAG);
    const Drawn = (rebuiltPages.forced ?? on) ? Rebuilt : Old;
    return <Drawn {...props} />;
  };
}
