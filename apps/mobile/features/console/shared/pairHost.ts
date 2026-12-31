import { approveHost } from "./deviceSource";

// Only the console grant goes to the gateway. The native bridge receives a
// workspace-scoped approval and authenticates the Mac separately.
export async function pairHost(
  endpoint: string,
  workspaceId: string,
  mint: () => Promise<{ accessToken: string }>,
  host: (id: string, approval: string) => Promise<void>,
) {
  if (new URL(endpoint).protocol !== "https:") throw new Error("Invalid gateway");
  const approval = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(32)),
    byte => byte.toString(16).padStart(2, "0")).join("");
  const { accessToken } = await mint();
  await approveHost(endpoint, workspaceId, approval, accessToken);
  try {
    await host(workspaceId, approval);
  } catch {
    throw Object.assign(new Error("Local window unavailable"), { macOpen: true });
  }
}
