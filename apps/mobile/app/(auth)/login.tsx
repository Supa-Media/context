import { LoginGate } from "../../features/auth/oneSignIn/LoginGate";

/** `/login` — email OTP, via `@convex-dev/auth`; the one sign-in when its flag is on (`LoginGate`). */
export default function LoginRoute() {
  return <LoginGate />;
}
