import { Platform } from "react-native";
import { useFlagOnceKnown } from "../flags/useFlag";
import { AlertsRow } from "./alerts/AlertsRow";
import { MESSAGE_ALERTS_FLAG } from "./alerts/flag";
import { NotificationPermission } from "./NotificationPermission";

/** Notifications, on an iPhone: whether this phone is told of new messages. */
export function NotificationSettings() {
  const alerts = useFlagOnceKnown(MESSAGE_ALERTS_FLAG);
  if (Platform.OS !== "ios" || alerts === undefined) return null;
  return alerts ? <AlertsRow /> : <NotificationPermission />;
}
