import type { ComponentType } from "react";
import type { FixtureParams } from "./FixtureScreen";
import { lazyView } from "../app/lazyView";

/**
 * The fixture screen and every fixture it can mount, as `app/e2e-fixture.tsx`
 * reaches it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, a real export (no `EXPO_PUBLIC_E2E_FIXTURE`)
 * carries none of that code: both flags are inlined, so the `require` drops
 * out and nothing is left to load. A fixture build with the split on loads it
 * as its own chunk. With the split off, the build is what it was
 * (projects/app-code-split, S3).
 *
 * It lives here rather than in the route so the route's first `process.env`
 * read stays its own gate, which `__tests__/fixtureRouteNeverShips.test.js`
 * reads out of the route source.
 */
export const FixtureScreen: ComponentType<{ params: FixtureParams }> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? process.env.EXPO_PUBLIC_E2E_FIXTURE === "1"
      ? lazyView(() => import("./FixtureScreen").then((m) => m.FixtureScreen))
      : NoFixture
    : // A plain require so Metro drops it when the flag folds on (see ../app/lazyView.tsx).
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./FixtureScreen").FixtureScreen;

function NoFixture() {
  return null;
}
