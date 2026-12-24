import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { useGlobalSearchParams, usePathname } from "expo-router";
import * as Notifications from "expo-notifications";
import { useFlagWhereConnected } from "../../flags/useFlag";
import { alertIdFrom, isOnScreen, threadOnScreen } from "./alertPlace";
import { MESSAGE_ALERTS_FLAG } from "./flag";
import { thisPhone } from "./phone";
import { keepAlerts } from "./phoneAlerts";
import { useAskPhones } from "./useAskPhones";

/** The iPhone waits three seconds to be told whether to show an alert, then shows none: answer well before that. */
const SHOW_WITHIN_MS = 1_500;

/** While somebody signed in has the app open: keeps their phone saved, and shows no banner for the thread on screen. */
export function AlertsHost() {
  const on = useFlagWhereConnected(MESSAGE_ALERTS_FLAG);
  return Platform.OS === "ios" && on ? <Host /> : null;
}

function Host() {
  const ask = useAskPhones();
  const quick = useAskPhones(SHOW_WITHIN_MS);
  const pathname = usePathname();
  const { thread } = useGlobalSearchParams<{ thread?: string | string[] }>();
  const reading = useRef(threadOnScreen(pathname, thread));
  reading.current = threadOnScreen(pathname, thread);

  useEffect(() => {
    if (ask !== null) void keepAlerts(thisPhone, ask);
  }, [ask]);

  useEffect(() => {
    if (quick === null) return;
    Notifications.setNotificationHandler({
      handleNotification: async (notification) => {
        const id = alertIdFrom(notification.request.content.data?.alert);
        const late = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), SHOW_WITHIN_MS));
        const show = !(await Promise.race([isOnScreen(id, reading.current, quick), late]));
        return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
      },
    });
    return () => Notifications.setNotificationHandler(null);
  }, [quick]);
  return null;
}
