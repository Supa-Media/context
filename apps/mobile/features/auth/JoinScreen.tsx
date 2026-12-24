import { useLocalSearchParams } from "expo-router";
import { useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { FlowWait } from "../flow/FlowEnd";
import { joinScreenFor } from "./joinInvite";
import { LoginScreen } from "./LoginScreen";

/**
 * `/join/<token>`: a friend's invite, opened from the email. It is `/login`
 * with who invited you on top (`LoginScreen`'s `join`), so the field, the code
 * and first run afterwards are the ones everybody else gets.
 *
 * `referrals.preview` needs no session and says only whether the link works
 * and who sent it. The server lets in exactly the address the invite went to;
 * a forwarded link does nothing for anybody else, and the page says so.
 */
export function JoinScreen() {
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const token = Array.isArray(params.token) ? params.token[0] : params.token;
  const live = token !== undefined && token.trim().length > 0 && token.length <= 100;
  const preview = useQuery(api.functions.referrals.preview, live ? { token } : "skip");
  const state = joinScreenFor(live ? token : undefined, preview);

  if (state.kind === "loading") return <FlowWait words="Checking this invite…" testID="join-loading" />;
  return <LoginScreen join={state} />;
}
