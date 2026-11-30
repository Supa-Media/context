/**
 * Settings → Feedback's "Share finished Tex conversations", asked of Tex's Worker (the Tex/Context split, 2026-11-30).
 *
 * Tex keeps each person's yes in its own object, so the switch is read and set through the gateway's
 * `FEEDBACK_SHARING_PATH` (`@supa-media/tex-contract` `staffData.cjs`) on the console's own grant for the person's
 * personal workspace. The gateway hands Tex the grant's person and `share` alone; Tex answers
 * `{ status: "ok", data: { sharing, changed } }`, or `refused` / `unavailable`.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { FEEDBACK_SHARING_PATH } from "@context/shared/src/texContract/staffData.cjs";
import { useConsoleGrant } from "../agent/useConsoleGrant";
import { chatPoster, type ChatPoster } from "../tex/chat/appChatRequest";
import { gatewayOriginFrom } from "../meetings/gateway";

/** The route on the gateway the MCP endpoint names, or null when that is not a URL. */
export function texSharingRoute(mcpEndpoint: string): string | null {
  const origin = gatewayOriginFrom(mcpEndpoint);
  return origin === null ? null : `${origin}${FEEDBACK_SHARING_PATH}`;
}

/** One call: `share` absent only asks. The switch's state, or null when Tex did not answer it. */
export async function texSharingCall(post: ChatPoster, share?: boolean): Promise<boolean | null> {
  const answer = await post(share === undefined ? {} : { share });
  const body = answer?.body as { status?: unknown; data?: { sharing?: unknown } } | null | undefined;
  return answer?.status === 200 && body?.status === "ok" && typeof body.data?.sharing === "boolean" ? body.data.sharing : null;
}

/**
 * The switch for the signed-in person: `sharing` is undefined while asking, null when it could not be read, and
 * `set` answers whether the change landed. With no personal workspace there is no switch (`sharing` null).
 */
export function useTexSharing({ workspaceId, endpoint }: { workspaceId: string | null; endpoint: string | null }) {
  const mint = useConsoleGrant();
  const route = endpoint === null ? null : texSharingRoute(endpoint);
  const post = useMemo<ChatPoster | null>(
    () =>
      route === null || workspaceId === null
        ? null
        : chatPoster({ route, mint: (refresh) => mint({ workspaceId: workspaceId as Id<"workspaces"> }, refresh).then((minted) => minted.accessToken) }),
    [mint, route, workspaceId],
  );
  const [sharing, setSharing] = useState<boolean | null | undefined>(undefined);
  useEffect(() => {
    if (post === null) {
      setSharing(null);
      return;
    }
    let live = true;
    setSharing(undefined);
    texSharingCall(post).then((now) => live && setSharing(now));
    return () => {
      live = false;
    };
  }, [post]);
  const set = useCallback(
    async (share: boolean) => {
      if (post === null) return false;
      const now = await texSharingCall(post, share);
      if (now === null) return false;
      setSharing(now);
      return true;
    },
    [post],
  );
  return { sharing, set };
}
