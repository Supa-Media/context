/** What this phone's app calls itself on a mail send, for the gateway's log (`appStamp`, SUPA-490). */

import { Platform } from "react-native";
import * as Application from "expo-application";
import * as Updates from "expo-updates";
import { appStamp } from "./appVersion";

export function sendStamp(): string | null {
  return appStamp({
    platform: Platform.OS,
    version: Application.nativeApplicationVersion,
    build: Application.nativeBuildVersion,
    embedded: Updates.isEmbeddedLaunch,
    updateId: Updates.updateId,
  });
}
