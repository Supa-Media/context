import { useLocalSearchParams } from "expo-router";
import { AlertScreen } from "../../../features/notifications/alerts/AlertScreen";

/**
 * `/alert/<id>`: a tapped alert. Under `(app)`, so somebody signed out signs in first and comes back here.
 * Nothing in the app links here: the id exists in that alert alone.
 */
export default function AlertRoute() {
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  return <AlertScreen id={Array.isArray(id) ? id[0] : id} />;
}
