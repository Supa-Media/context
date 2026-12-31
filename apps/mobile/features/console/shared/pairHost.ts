type Mint = () => Promise<{ accessToken: string }>;

/** Over the pinned gateway, kept nowhere. */
async function approveHost(endpoint: string, workspaceId: string, approval: string, access: string, send: typeof fetch, move?: "mac" | "cloud") {
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || workspaceId === "") throw new Error("Invalid workspace");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const reply = await send(`${url.origin}/device-workspace/approve`, {
      method: "POST", redirect: "error", credentials: "omit", cache: "no-store", signal: controller.signal,
      headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId, approval, ...(move ? { move } : {}) }),
    });
    if (reply.status === 409 || reply.status === 403) {
      const said: unknown = move ? await reply.json().catch(() => null) : null;
      const message = (said as { message?: unknown } | null)?.message;
      const refusal = typeof message === "string" ? { refusal: message } : {};
      throw Object.assign(new Error("Hosting unavailable"), { hostingStatus: reply.status, ...refusal });
    }
    if (!reply.ok || (await reply.json()).workspaceId !== workspaceId) throw new Error("Hosting unavailable");
  } finally {
    clearTimeout(timer);
  }
}

async function approved(endpoint: string, workspaceId: string, mint: Mint, move?: "mac" | "cloud") {
  if (new URL(endpoint).protocol !== "https:") throw new Error("Invalid gateway");
  const approval = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(32)),
    byte => byte.toString(16).padStart(2, "0")).join("");
  const { accessToken } = await mint();
  await approveHost(endpoint, workspaceId, approval, accessToken, globalThis.fetch, move);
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
