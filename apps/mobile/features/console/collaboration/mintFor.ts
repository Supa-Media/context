import { OtherAccountError } from "../../offline/account";
import { maySend } from "../../offline/filed";
import type { KeyValueStore } from "../../offline/memory";
import type { CollaborationResponse, CollaborationTransport } from "./durable";

export async function mintFor(store: KeyValueStore, transport: CollaborationTransport, rejected?: string): Promise<string> {
  if (!maySend(store)) throw new OtherAccountError();
  const token = await transport.mint(rejected);
  if (!maySend(store)) throw new OtherAccountError();
  return token;
}

/**
 * One authorized request, with at most one credential refresh.
 *
 * The console's grant is shared by the editor, presence and the agent, and
 * minting for this instance revokes the token minted before it. So a 401 is
 * usually a token another consumer rotated — or one that expired on the
 * server first — not a revocation. Treating it as terminal is what stranded
 * a note on "access revoked" when presence refreshed its credential. A 401
 * with the replacement, or a 403, is the gateway's real answer.
 */
export async function authorized(
  store: KeyValueStore,
  transport: CollaborationTransport,
  body: Parameters<CollaborationTransport["request"]>[1],
  stopped: () => boolean,
): Promise<CollaborationResponse> {
  const token = await mintFor(store, transport);
  try {
    return await transport.request(token, body);
  } catch (error) {
    if (!(error instanceof Error && error.message === "401") || stopped()) throw error;
    return await transport.request(await mintFor(store, transport, token), body);
  }
}
