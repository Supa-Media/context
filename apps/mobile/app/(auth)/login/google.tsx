import { GoogleSignInScreen } from "../../../features/auth/oneSignIn/GoogleSignInScreen";

/**
 * `/login/google` — where Google's sign-in callback sends the browser (`?g=…&next=…&from=…`), step 3 of the one
 * sign-in. Deliberately reached from no control in the app (`features/app/unreachableRoutes.ts`).
 */
export default function GoogleSignInRoute() {
  return <GoogleSignInScreen />;
}
