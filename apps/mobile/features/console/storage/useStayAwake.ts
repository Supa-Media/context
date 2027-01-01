import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { getDesktopBridge } from "@context/desktop-bridge";
import type { MacHosting } from "./macHost";

/**
 * The switch that keeps this computer awake while it is plugged in and keeps a workspace. `undefined` where there is
 * none to turn: a browser, a phone, a desktop app from before it, or until the app has said which way it is.
 */
export function useStayAwake(here: boolean): MacHosting["stayAwake"] {
  const ask = here && Platform.OS === "web" ? getDesktopBridge()?.stayAwake : undefined;
  const [on, setOn] = useState<boolean>();
  useEffect(() => {
    if (ask === undefined) return;
    let active = true;
    // An app that can't say has no switch to show.
    void ask().then((now) => { if (active) setOn(now); }, () => {});
    return () => { active = false; };
  }, [ask]);
  // The switch shows what the app answered, not what was asked of it.
  const set = useCallback((next: boolean) => void ask?.(next).then(setOn, () => {}), [ask]);
  return ask === undefined || on === undefined ? undefined : { on, set };
}
