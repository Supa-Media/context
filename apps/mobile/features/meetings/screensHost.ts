/**
 * What Meetings' own screens are told about where they are drawn. It names none of their types, since Context builds
 * without them; the pages that take these say what fits.
 */
import { Linking, Platform } from "react-native";
import { getDesktopBridge } from "@context/desktop-bridge";
import { onRecorderLevel, onRecorderSplit, previewWords, type SplitLevel } from "../recordings";
import { browserName, MAC_APP_URL, onMac, onPhoneOrTablet } from "./capture";

/** The browser on this computer; null in the Mac app, on a phone and on a tablet. */
export function computerBrowser(): { name: string | null; mac: boolean } | null {
  if (Platform.OS !== "web" || getDesktopBridge() !== null || onPhoneOrTablet()) return null;
  const name = browserName();
  return { name: name === "This browser" ? null : name, mac: onMac() };
}

export const openMacApp = (): void => void Linking.openURL(MAC_APP_URL).catch(() => {});

/** The Mac app and a browser measure the microphone and the call apart; a phone has one number, the microphone's. */
export const hearSound = (listener: (level: SplitLevel | null) => void): (() => void) => {
  const bridge = getDesktopBridge();
  if (bridge !== null && typeof bridge.onLevel === "function") return bridge.onLevel(({ mic, systemAudio }) => listener({ you: mic, call: systemAudio }));
  let last: SplitLevel | null = null;
  const tell = (level: SplitLevel | null) => listener((last = level));
  const offs = [
    onRecorderSplit(tell),
    onRecorderLevel((one) => {
      if ((last?.call ?? null) === null) tell(one === null ? null : { you: one, call: null });
    }),
  ];
  return () => offs.forEach((off) => off());
};

/** The words being said now, which reach no note and no transcript until they settle. */
export const hearWords = previewWords;
