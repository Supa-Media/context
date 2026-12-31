/** What Meetings' own screens (`packages/meetings/screens`) are told about where they are drawn. */
import { Linking, Platform } from "react-native";
import { getDesktopBridge } from "@context/desktop-bridge";
import type { ComputerBrowser, HearSound, SoundLevel } from "@context/meetings/screens";
import { browserName, MAC_APP_URL, onMac, onPhoneOrTablet } from "./capture";
import { onRecorderLevel, onRecorderSplit } from "./capture/level";

/** The browser on this computer; null in the Mac app, on a phone and on a tablet. */
export function computerBrowser(): ComputerBrowser | null {
  if (Platform.OS !== "web" || getDesktopBridge() !== null || onPhoneOrTablet()) return null;
  const name = browserName();
  return { name: name === "This browser" ? null : name, mac: onMac() };
}

export const openMacApp = (): void => void Linking.openURL(MAC_APP_URL).catch(() => {});

/** The Mac app and a browser measure the microphone and the call apart; a phone has one number, the microphone's. */
export const hearSound: HearSound = (listener) => {
  const bridge = getDesktopBridge();
  if (bridge !== null && typeof bridge.onLevel === "function") return bridge.onLevel(({ mic, systemAudio }) => listener({ you: mic, call: systemAudio }));
  let last: SoundLevel | null = null;
  const tell = (level: SoundLevel | null) => listener((last = level));
  const offs = [
    onRecorderSplit(tell),
    onRecorderLevel((one) => {
      if ((last?.call ?? null) === null) tell(one === null ? null : { you: one, call: null });
    }),
  ];
  return () => offs.forEach((off) => off());
};
