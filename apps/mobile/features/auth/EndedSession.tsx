import { useEffect } from "react";
import { useAuthActions, useAuthToken } from "@convex-dev/auth/react";
import { ConvexHttpClient } from "convex/browser";
import { useConvex } from "convex/react";
import { api } from "@context/convex/_generated/api";

/**
 * How long the refusal has to last before the server is asked, and between
 * asks. Longer than a sign-out pressed here takes to clear this device
 * (`CLEAR_DEADLINE_MS`, two seconds), so that one always goes first.
 */
export const ASK_AFTER_MS = 5_000;

/**
 * Whether the session this token was issued for is over. The server answers a
 * session that has ended with an empty list, and a live one with at least
 * itself. Its own request with its own token, not the open connection: that
 * one is also refused for a moment while the app is still signing in.
 */
async function isOver(url: string, token: string): Promise<boolean> {
  const http = new ConvexHttpClient(url, { auth: token, logger: false });
  return (await http.query(api.functions.emailProof.mySessions, {})).length === 0;
}

/**
 * Takes this device to sign-in when its session was ended somewhere else.
 *
 * The server refuses an ended session at once, but the app goes on believing
 * its token until it expires, up to an hour later, and a reload keeps the
 * token too. Until then a page stayed up with its lists refused (SUPA-438).
 *
 * `refused` is only the reason to ask; nothing is signed out on it alone. A
 * server that cannot be reached, or says the session is live, changes nothing.
 * Signing out here is the library's own, as when the token expires: it drops
 * the token and leaves edits that are waiting on this device where they are.
 */
export function EndedSession({ refused }: { refused: boolean }) {
  const url = useConvex()?.url;
  const token = useAuthToken();
  const signOut = useAuthActions()?.signOut;

  useEffect(() => {
    if (!refused || !token || !url || signOut === undefined) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      const over = await isOver(url, token).catch(() => false);
      if (gone) return;
      if (over) void signOut();
      else timer = setTimeout(ask, ASK_AFTER_MS);
    };
    timer = setTimeout(ask, ASK_AFTER_MS);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [refused, signOut, token, url]);

  return null;
}
