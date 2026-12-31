import { join } from "node:path";

const { APP_SCREENS } = require("../../../scripts/app-screens.cjs") as { APP_SCREENS: readonly string[] };

/** The folder of every app's screens, for a test that reads the console's source for a rule. */
export const appScreens: readonly string[] = APP_SCREENS.map((folder) => join(__dirname, "../../..", folder));
/** The same from `apps/mobile`. */
export const appScreensHere: readonly string[] = APP_SCREENS.map((folder) => `../../${folder}`);
