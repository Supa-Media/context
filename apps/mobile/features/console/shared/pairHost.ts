import { approveHost } from "./deviceSource";

type Mint = () => Promise<{ accessToken: string }>;

async function approved(endpoint: string, workspaceId: string, mint: Mint, move?: "mac" | "cloud") {
  if (new URL(endpoint).protocol !== "https:") throw new Error("Invalid gateway");
  const approval = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(32)),
    byte => byte.toString(16).padStart(2, "0")).join("");
  const { accessToken } = await mint();
  await approveHost(endpoint, workspaceId, approval, accessToken, move);
  return approval;
}

/** The owner's yes to one switch, one way, good for a few minutes. The Mac app spends it under its own credential. */
export const approveMove = (endpoint: string, workspaceId: string, move: "mac" | "cloud", mint: Mint) =>
  approved(endpoint, workspaceId, mint, move);

// Only the console grant goes to the gateway. The native bridge receives a
// workspace-scoped approval and authenticates the Mac separately.
export async function pairHost(
  endpoint: string,
  workspaceId: string,
  mint: Mint,
  host: (id: string, approval: string) => Promise<void>,
) {
  const approval = await approved(endpoint, workspaceId, mint);
  try {
    await host(workspaceId, approval);
  } catch {
    throw Object.assign(new Error("Mac pairing failed"), { macPairing: true });
  }
}
