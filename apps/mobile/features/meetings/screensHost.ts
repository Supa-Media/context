/**
 * What Meetings' own screens are told about where they are drawn. It names none of their types, since Context builds
 * without them; the pages that take these say what fits.
 */
import { useEffect, useState } from "react";
import { Linking, Platform } from "react-native";
import { getDesktopBridge } from "@context/desktop-bridge";
import { askForCallAudioAgain, browserName, callAudioGivenUp, MAC_APP_URL, onCallAudioMemory, onMac, onPhoneOrTablet, readCallAudioMemory, STOP_ASKING_AFTER } from "./capture";
import { recordings } from "./recordings";

/** The browser on this computer; null in the Mac app, on a phone and on a tablet. */
export function computerBrowser(): { name: string | null; mac: boolean } | null {
  if (Platform.OS !== "web" || getDesktopBridge() !== null || onPhoneOrTablet()) return null;
  const name = browserName();
  return { name: name === "This browser" ? null : name, mac: onMac() };
}

/** Whether this browser has stopped being asked for a call's sound, after how many meetings, and asking again. */
export function useCallAudioGivenUp(): { givenUp: { browser: string | null; meetings: number } | null; onAskAgain: () => void } {
  const [memory, setMemory] = useState(readCallAudioMemory);
  useEffect(() => onCallAudioMemory(() => setMemory(readCallAudioMemory())), []);
  const browser = browserName();
  return { givenUp: callAudioGivenUp(memory) ? { browser: browser === "This browser" ? null : browser, meetings: STOP_ASKING_AFTER } : null, onAskAgain: askForCallAudioAgain };
}

export const openMacApp = (): void => void Linking.openURL(MAC_APP_URL).catch(() => {});

/** How loud the person and the call are, for the meters. */
export const hearSound = recordings.live.onLoudness;

/** The words being said now, which reach no note and no transcript until they settle. */
export const hearWords = recordings.live.preview;
