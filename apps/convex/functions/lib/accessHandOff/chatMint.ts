/**
 * The action's half of a group chat's sign-in (`chatConnection.ts`): the secret made here, the token said once, and its
 * connection given to its object before anybody holds the token.
 */

import type { ActionCtx } from "../../../_generated/server";
import { objectToken } from "../../../../mcp/src/workspaceStore/access.js";
import { hashToken } from "../crypto";
import { json, randomOpaqueToken } from "../gatewayAuth";
import type { KeptChat } from "./chatConnection";
import { objectSecret, openConnectionsWithin, putConnection, saidIfUnset } from "./objectMint";

/** How long the object may take, and how often it is asked, while somebody waits for Tex. */
const PUT_TIMEOUT_MS = 4_000;
const PUT_TRIES = 2;

/** What the minting mutation is handed, and the token to answer with once it has. */
export interface ChatMint {
  args: { secret: string; hashedAccessToken: string; hashedRefreshToken: string };
  /** The token, once its object has it; null when the object did not take it, and nobody is to be given it. */
  token: (ctx: ActionCtx, kept: KeptChat | undefined) => Promise<string | null>;
}

export async function chatMint(): Promise<ChatMint> {
  const secret = objectSecret();
  return {
    // Hashes of values nobody is given: the token names an object, known once the chat's holder is, and has no refresh token.
    args: { secret, hashedAccessToken: await hashToken(`unissued_${secret}`), hashedRefreshToken: await hashToken(`unissued_${randomOpaqueToken(32)}`) },
    token: async (ctx, kept) => {
      if (kept === undefined) {
        saidIfUnset();
        return null;
      }
      for (let tried = 0; tried < PUT_TRIES; tried += 1) {
        if (await putConnection(ctx, kept.personal, kept.row, openConnectionsWithin(PUT_TIMEOUT_MS))) return objectToken("access", kept.personal, secret);
      }
      console.error(JSON.stringify({ event: "chat_connection_not_kept" }));
      return null;
    },
  };
}

/** The answer when the object did not take a chat's connection: the same as a scheduled turn's (`jobMint.ts`). */
export const notKept = (): Response => json({ error: "connection_not_kept" }, 503);
