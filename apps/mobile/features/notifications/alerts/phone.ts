import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo-modules-core";
import * as Notifications from "expo-notifications";
import { openStore } from "../../offline/store";
import type { Kept, Permission, Phone } from "./phoneAlerts";

function permissionOf(value: Notifications.NotificationPermissionsStatus): Permission {
  return {
    allowed: value.granted || value.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL,
    canAskAgain: value.canAskAgain,
  };
}

/** The half of Expo's library that remembers whether to give the address out again at each start. */
interface Registration {
  setRegistrationInfoAsync(info: string): Promise<void>;
}
/** What Expo's library reads as off. Text, because its own call for this passes null, which the iPhone's half refuses. */
export const NOT_REGISTERED = JSON.stringify({ isEnabled: false });

const KEPT_KEY = "context.phone-alerts.kept";

/** What was kept, or null for anything that isn't that. */
function keptFrom(text: string | null): Kept | null {
  try {
    const value = JSON.parse(text ?? "null") as { address?: unknown; left?: unknown } | null;
    return typeof value?.address === "string" ? { address: value.address, ...(value.left === true ? { left: true as const } : {}) } : null;
  } catch {
    return null;
  }
}

/** This iPhone. Its address is Expo's name for it, never logged. */
export const thisPhone: Phone = {
  permission: async () => permissionOf(await Notifications.getPermissionsAsync()),
  // No badge: part 1 puts no number on the app's icon.
  request: async () => permissionOf(await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: false, allowSound: true } })),
  address: async () => {
    const projectId: unknown = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (typeof projectId !== "string") throw new Error("No project to get an address from");
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  },
  // Not `openStore().get`, which answers a failed read as nothing kept: that would show alerts as off while they come.
  kept: async () => keptFrom(await AsyncStorage.getItem(KEPT_KEY)),
  keep: async (kept) => (kept === null ? await openStore().remove(KEPT_KEY) : await openStore().set(KEPT_KEY, JSON.stringify(kept))),
  quiet: async () => {
    // Expo's library gives the address out again at each start once it has made one. Each step is tried whatever the
    // others do: the first stops one on its way and then fails here, the second is what turns it off.
    const steps = [
      () => Notifications.setAutoServerRegistrationEnabledAsync(false),
      async () => await requireOptionalNativeModule<Registration>("NotificationsServerRegistrationModule")?.setRegistrationInfoAsync(NOT_REGISTERED),
      () => Notifications.unregisterForNotificationsAsync(),
    ];
    for (const step of steps) await step().catch(() => {});
  },
};
