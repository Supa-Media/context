import { useEffect } from "react";
import { Platform } from "react-native";
import { useRootNavigationState, useRouter } from "expo-router";
import * as Notifications from "expo-notifications";
import { useConvexAuth } from "convex/react";
import { alertHref, alertIdFrom } from "./alertPlace";
import { thisPhone } from "./phone";
import { leaveThisPhone } from "./phoneAlerts";

/**
 * Opens a tapped alert, whether the app was open, in the background, or started by the tap. Above the sign-in gate, so
 * a tap while signed out is kept: `/alert/<id>` is what the gate comes back to. And while nobody is signed in, no alert
 * shows here.
 */
export function AlertTaps() {
  return Platform.OS === "ios" ? <Taps /> : null;
}

function Taps() {
  const router = useRouter();
  const ready = useRootNavigationState()?.key !== undefined;
  const { isAuthenticated, isLoading } = useConvexAuth();
  const nobody = !isLoading && !isAuthenticated;
  useEffect(() => {
    if (nobody) void leaveThisPhone(thisPhone);
  }, [nobody]);
  const tapped = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!ready || !tapped || tapped.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const id = alertIdFrom(tapped.notification.request.content.data?.alert);
    // Taken once: the iPhone keeps handing over the last tap, so a restart would open it again.
    Notifications.clearLastNotificationResponse();
    if (id !== null) router.push(alertHref(id) as never);
  }, [ready, router, tapped]);
  return null;
}
