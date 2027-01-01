import { Platform, TurboModuleRegistry } from "react-native";
import type { CardDoor } from "./card";

export function hasVoltra(): boolean {
  try {
    return Platform.OS === "ios" && TurboModuleRegistry.get("NativeVoltra") != null;
  } catch { return false; }
}

export function voltraDoor(): CardDoor | null {
  if (!hasVoltra()) return null;
  try {
    const { Voltra }: typeof import("@use-voltra/ios") = require("@use-voltra/ios");
    const client: typeof import("@use-voltra/ios-client") = require("@use-voltra/ios-client");
    const { meetingCard }: typeof import("./layout") = require("./layout");
    return {
      enabled: () => client.areLiveActivitiesEnabled(),
      draw: (payload) => meetingCard(payload, Voltra),
      async start(activityName, card, deepLinkUrl) {
        await client.startLiveActivity(card, { activityName, deepLinkUrl });
      },
      update: (name, card) => client.updateLiveActivity(name, card),
      active: (name) => client.isLiveActivityActive(name),
      stop: (name) => client.stopLiveActivity(name, { dismissalPolicy: "immediate" }),
      stopAll: () => client.endAllLiveActivities(),
      taps(hear) {
        const subscription = client.addVoltraListener("interaction", hear);
        return () => subscription.remove();
      },
    };
  } catch { return null; }
}
