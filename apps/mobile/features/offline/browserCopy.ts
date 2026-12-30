import { Platform } from "react-native";
import { useFlagOrDefaultWhereConnected } from "../flags/useFlag";

/** The flag behind the browser's copy of opened notes and pages (SUPA-272 option C). On by default; its off row is the rollback. */
export const BROWSER_COPY_FLAG = "app.browser-copy";

/**
 * Whether this runtime shows a browser copy of a note or page it opened before: a browser tab only (the apps keep their own
 * mirror) and only with `app.browser-copy` on. Off means server-first, exactly as before.
 */
export function useBrowserCopy(): boolean {
  const flag = useFlagOrDefaultWhereConnected(BROWSER_COPY_FLAG);
  return Platform.OS === "web" && flag;
}
