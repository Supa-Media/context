/**
 * One page of an app, drawn by its rebuilt version for whoever has the switch on and by the old one for everyone else.
 * The old version, its line in `appViews.ts` and the switch go once every page is rebuilt (SUPA-542).
 */

import type { ReactNode } from "react";
import { useFlagOnceKnown } from "../../../../flags/useFlag";

export const REBUILT_PAGES_FLAG = "projects.rebuilt-pages";

/** For a fixture or a test: which version is drawn, whatever the switch says. */
export const rebuiltPages: { forced: boolean | null } = { forced: null };

type Page<P> = (props: P) => ReactNode;

export function eitherPage<P extends object>(Old: Page<P>, Rebuilt: Page<P>): Page<P> {
  return function EitherPage(props: P) {
    // Known on the first draw once the app has the answer, so the old page isn't drawn, and its reads made, in between.
    const on = useFlagOnceKnown(REBUILT_PAGES_FLAG) === true;
    const Drawn = (rebuiltPages.forced ?? on) ? Rebuilt : Old;
    return <Drawn {...props} />;
  };
}
