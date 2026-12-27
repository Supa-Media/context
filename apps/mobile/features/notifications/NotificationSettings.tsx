import { Platform } from "react-native";
import { AlertsRow } from "./alerts/AlertsRow";

/** Notifications, on an iPhone: whether this phone is told of new messages. On its own page, the page's title is the heading. */
export function NotificationSettings({ ownPage = false }: { ownPage?: boolean }) {
  return Platform.OS === "ios" ? <AlertsRow heading={!ownPage} /> : null;
}
