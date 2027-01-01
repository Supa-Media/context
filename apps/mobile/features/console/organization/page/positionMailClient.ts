import type { Id } from "@context/convex/_generated/dataModel";
import { useCallback } from "react";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { postDataSync } from "../../files/data/dataSync";
import type { SeatMailSent } from "../../files/folderPage/bots/botPanelOrg";
import { MCP_ENDPOINT } from "../../placeholderData";
import type { ConsoleContext } from "../../types";

/** The gateway's route for it (`apps/mcp/src/http/positionMailRoute.js`). */
export const POSITION_MAIL_PATH = "/files/position-mail";

type Post = typeof postDataSync;

/**
 * Mail to a seat, as the reader's own seat: `POST /@<slug>/files/position-mail` `{workspaceId, to, text}`, the same
 * `write mail` an agent sends to `role:<pos-N>`. The conversation it went into, or the gateway's reason in words.
 */
export async function sendPositionMail(options: { url: string; token: Parameters<Post>[0]["token"]; workspaceId: string; to: string; text: string; post?: Post }): Promise<SeatMailSent> {
  const post = options.post ?? postDataSync;
  const answer = await post({ url: options.url, token: options.token, payload: { workspaceId: options.workspaceId, to: options.to, text: options.text } });
  if (answer === null) return { error: "That didn't send. Check your connection and try again." };
  const body = answer.body ?? {};
  if (answer.status === 200 && typeof body.path === "string") return { path: body.path };
  if (typeof body.error === "string" && body.error.length > 0 && !/^[a-z_]+$/.test(body.error)) return { error: body.error };
  return { error: "That didn't send. Try again, or mail the bot directly." };
}

/** The office's sender for a workspace, on the console's own grant. */
export function usePositionMail(context: Pick<ConsoleContext, "id" | "slug">) {
  const mint = useConsoleGrant();
  return useCallback(
    (to: string, text: string) =>
      sendPositionMail({
        url: `${new URL(MCP_ENDPOINT).origin}/@${encodeURIComponent(context.slug)}${POSITION_MAIL_PATH}`,
        token: async (refresh) => (await mint({ workspaceId: context.id as Id<"workspaces"> }, refresh)).accessToken,
        workspaceId: context.id,
        to,
        text,
      }),
    [context.id, context.slug, mint],
  );
}
