/**
 * Sign-in codes texted from Tex's own line (Billy, product owner, 2026-12-01, building the Sayo and Seyi meeting's
 * requirement 8: "if the person has Tex, send the code from Tex over text, and keep the email login too").
 *
 * Someone who texts Tex gets their sign-in code in that same thread, from the number they already know, instead of
 * from Context's separate SMS sender. Nothing else about the code changes: Context mints it, keeps only its keyed
 * hash in `phoneCodes`, and checks it, so it is still six digits, typed back by the person, good once, for ten
 * minutes, with five wrong tries and the per-phone and per-hour limits of `phoneSignIn.ts` on top.
 *
 *     sign-in page ─▶ phoneSignIn.start ─▶ textCode
 *                                            ├─ the phone texts Tex ─▶ Tex's Worker POST /sign-in-code { phone, code }
 *                                            │                           └─ into that phone's own 1:1 chat, or "no_chat"
 *                                            └─ otherwise, or Tex did not send it ─▶ Context's SMS sender, as before
 *
 * The call is behind the Worker's own secret (`AGENT_WORKER_SECRET`, the one its `/agent-texts/*` calls carry here),
 * over HTTPS to `TEX_AGENT_ORIGIN`, set by the deploy (the Worker's workers.dev host). Unset, nothing changes. Tex's
 * Worker texts the code itself and never hands it to the model: its chat records that a code went, not the code.
 */

export const TEX_AGENT_ORIGIN_ENV = "TEX_AGENT_ORIGIN";
export const SIGN_IN_CODE_PATH = "/sign-in-code";
/** The sign-in page waits on this; a slow line falls back to SMS rather than leave the person staring. */
export const TEX_CODE_TIMEOUT_MS = 8_000;

type Environment = Record<string, string | undefined>;

/** Tex's Worker, as a bare https origin, or `null` when this deployment has none (or a malformed one). */
export function texAgentOrigin(env: Environment = process.env): string | null {
  const raw = env[TEX_AGENT_ORIGIN_ENV]?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "" && url.pathname !== "/") return null;
  return url.origin;
}

/** Whether codes can go from Tex's line on this deployment at all. */
export function texCodesReady(env: Environment = process.env): boolean {
  return texAgentOrigin(env) !== null && Boolean(env.AGENT_WORKER_SECRET?.trim());
}

export type TexCodeOutcome = "sent" | "no_chat" | "failed";

/**
 * Ask Tex's Worker to text `code` to `phone` in that phone's own 1:1 chat. `sent` only when the Worker says so;
 * anything else (no chat, a refusal, a timeout, a malformed answer) is not, and the caller texts it another way.
 */
export async function textCodeFromTex(
  phone: string,
  code: string,
  { env = process.env, fetcher = fetch }: { env?: Environment; fetcher?: typeof fetch } = {},
): Promise<TexCodeOutcome> {
  const origin = texAgentOrigin(env);
  const secret = env.AGENT_WORKER_SECRET?.trim();
  if (origin === null || !secret) return "failed";
  try {
    const response = await fetcher(`${origin}${SIGN_IN_CODE_PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ phone, code }),
      redirect: "manual",
      signal: AbortSignal.timeout(TEX_CODE_TIMEOUT_MS),
    });
    if (!response.ok) return "failed";
    const answer = (await response.json().catch(() => null)) as { status?: unknown } | null;
    return answer?.status === "sent" ? "sent" : answer?.status === "no_chat" ? "no_chat" : "failed";
  } catch {
    return "failed";
  }
}
