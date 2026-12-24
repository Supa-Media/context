import { View } from "react-native";
import { useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { useColors } from "../../design/theme";
import { LoginScreen } from "../LoginScreen";
import { OneSignInScreen } from "./OneSignInScreen";

/**
 * `/login`: today's screen, or the one sign-in when `CONTEXT_ONE_SIGNIN` is on (`oneSignIn.settings`). With the
 * flag off this draws exactly today's `LoginScreen`. Until the answer arrives the page stays quiet (UI guide
 * section 7: never draw a screen that may be swapped a moment later).
 */
export function LoginGate() {
  const colors = useColors();
  const settings = useQuery(api.functions.oneSignIn.settings, {});
  if (settings === undefined) return <View style={{ flex: 1, backgroundColor: colors.noteSheet }} testID="login-waiting" />;
  if (settings.on) return <OneSignInScreen google={settings.google} />;
  return <LoginScreen />;
}
