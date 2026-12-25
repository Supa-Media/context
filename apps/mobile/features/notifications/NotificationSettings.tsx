import { Platform } from "react-native";
import { useFlagOnceKnown } from "../flags/useFlag";
import { AlertsRow } from "./alerts/AlertsRow";
import { MESSAGE_ALERTS_FLAG } from "./alerts/flag";
import { NotificationPermission } from "./NotificationPermission";

/** Notifications, on an iPhone: whether this phone is told of new messages. On its own page, the page's title is the heading. */
export function NotificationSettings({ ownPage = false }: { ownPage?: boolean }) {
  const alerts = useFlagOnceKnown(MESSAGE_ALERTS_FLAG);
  if (Platform.OS !== "ios" || alerts === undefined) return null;
  return alerts ? <AlertsRow heading={!ownPage} /> : <NotificationPermission heading={!ownPage} />;
}
