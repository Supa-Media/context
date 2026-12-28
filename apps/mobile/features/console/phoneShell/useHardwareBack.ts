import { useEffect, useRef } from "react";
import { BackHandler, Platform } from "react-native";

/**
 * Android's own Back, while something is open over the page: it closes that, where the app would otherwise go to the
 * page before or leave. The one opened last is asked first. A menu and Settings are `Modal`s and hear it themselves.
 */
export function useHardwareBack(open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (Platform.OS !== "android" || !open) return undefined;
    const heard = BackHandler.addEventListener("hardwareBackPress", () => {
      latest.current();
      return true;
    });
    return () => heard.remove();
  }, [open]);
}
