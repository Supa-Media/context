/** The gateway's side of a ticket this deployment signs: the real check, against the public half of the suite's key. */
import { createPublicKey } from "node:crypto";
import { vi } from "vitest";
import { forgetPublishedKeys, openSignedTicket, signTicket } from "../../mcp/src/texStore/signedTicket.js";

const privateKey = () => process.env.JWT_PRIVATE_KEY!;

export async function openTexStoreTicket(ticket: string, now = Date.now()): Promise<{ workspaceId: string; owners: string[] } | null> {
  // A test may set a key of its own, so none is kept from the last call.
  forgetPublishedKeys();
  const published = async () => Response.json({ keys: [createPublicKey(privateKey()).export({ format: "jwk" })] });
  return await openSignedTicket(ticket, { now, base: "https://control.example.invalid", fetchImpl: published as unknown as typeof fetch });
}

/** A ticket as `lib/objectTicket.ts` signs one, for a test that calls a door by hand. */
export const signedTicket = (workspaceId: string, owners: string[] = [`person:${workspaceId}`], now = Date.now()) =>
  signTicket({ privateKey: privateKey(), workspaceId, owners, now, ttlMs: 300_000 });

/**
 * Waits out the tickets being signed or checked now. That runs off this thread, in real time, so under a fake clock a busy
 * runner can outlast a call's whole timeout unless each step waits for it. Put back by `vi.restoreAllMocks()`.
 */
export function watchTicketCrypto(): () => Promise<void> {
  const { subtle } = crypto;
  let busy = 0;
  for (const name of ["importKey", "sign", "verify", "digest"] as const) {
    const real = subtle[name].bind(subtle) as (...args: unknown[]) => Promise<never>;
    vi.spyOn(subtle, name).mockImplementation(async (...args: unknown[]) => {
      busy += 1;
      try {
        return await real(...args);
      } finally {
        busy -= 1;
      }
    });
  }
  return async () => {
    while (busy > 0) await new Promise((resolve) => setImmediate(resolve));
  };
}
