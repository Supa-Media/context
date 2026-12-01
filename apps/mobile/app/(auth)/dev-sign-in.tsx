import { DevSignInScreen } from "../../features/auth/DevSignInScreen";

/**
 * `/dev-sign-in`: persona sign-in for supa.media developers, behind Cloudflare Access on previews and staging,
 * reached by typing the address on a preview or staging.
 */
export default function DevSignInRoute() {
  return <DevSignInScreen />;
}
