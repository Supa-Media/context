import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import type { Permission, Phone } from "./phoneAlerts";

function permissionOf(value: Notifications.NotificationPermissionsStatus): Permission {
  return {
    allowed: value.granted || value.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL,
    canAskAgain: value.canAskAgain,
  };
}

/**
 * Nobody is signed in here, so nothing more shows on this iPhone, whether or not our server heard the sign-out: the sign-in
 * library drops that call's failure. Turning alerts on, or opening the app with them on, takes the address up again.
 */
export async function quietThisPhone(): Promise<void> {
  try {
    await Notifications.unregisterForNotificationsAsync();
  } catch {
    // Tried again the next time the app opens signed out.
  }
}

/** This iPhone. Its address is Expo's name for it, never logged or stored here. */
export const thisPhone: Phone = {
  permission: async () => permissionOf(await Notifications.getPermissionsAsync()),
  // No badge: part 1 puts no number on the app's icon.
  request: async () => permissionOf(await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: false, allowSound: true } })),
  address: async () => {
    const projectId: unknown = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (typeof projectId !== "string") throw new Error("No project to get an address from");
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  },
};
