import { Platform } from "react-native";
import { Redirect } from "expo-router";
import { StaffConsole } from "../../../features/admin/console/StaffConsole";
import { DEFAULT_PLACE, adminPath } from "../../../features/admin/place";

/**
 * `/admin` — the staff console: on the web the redesigned one
 * (`features/admin/console`), which keeps its place in the address hash; in
 * the phone app the old one's front door, its Growth tab. tex.lc/admin is
 * Tex's own Worker's page now.
 *
 * In the phone app a redirect rather than a second copy of the page, so every
 * place in the console has exactly one address (`features/admin/place.ts`)
 * and the bare one is not a seventh spelling of Growth. It replaces rather
 * than pushes, so Back from `/admin/growth` does not land here and bounce
 * straight back.
 *
 * **Reached by typing the address, and by nothing else.** No rail row, no strip
 * pill, no key: putting it on one of those would say it belongs to whichever
 * context is selected, which is the thing it is not. That makes it the one
 * deliberate exception in `features/app/reachability.ts`, which requires every
 * other route under `(app)` to have a control leading to it at every density —
 * the guard that would have caught a phone losing its only route to
 * `/meetings`. Anything added here needs a way in or an entry on that list.
 */
export default function AdminRoute() {
  // On the web, the redesigned staff console, its place in the address hash (`features/admin/console`).
  if (Platform.OS === "web") return <StaffConsole />;
  return <Redirect href={adminPath(DEFAULT_PLACE)} />;
}
