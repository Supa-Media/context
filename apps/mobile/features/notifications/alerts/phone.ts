import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { openStore } from "../../offline/store";
import type { Kept, Permission, Phone } from "./phoneAlerts";

function permissionOf(value: Notifications.NotificationPermissionsStatus): Permission {
  return {
    allowed: value.granted || value.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL,
    canAskAgain: value.canAskAgain,
  };
}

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
  kept: async () => keptFrom(await openStore().get(KEPT_KEY)),
  keep: async (kept) => (kept === null ? await openStore().remove(KEPT_KEY) : await openStore().set(KEPT_KEY, JSON.stringify(kept))),
  quiet: async () => {
    // Expo's library gives the address out again at each start once it has made one. Each is tried whatever the other does.
    await Notifications.setAutoServerRegistrationEnabledAsync(false).catch(() => {});
    await Notifications.unregisterForNotificationsAsync().catch(() => {});
  },
};
