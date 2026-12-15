// The callback can reach only the gateway for this physical room's tenant.
// Never persist a live grant, frame, or gateway credential on the pool.
export const RELAY_PATH = "/__preview/authorize-live-relay";
const SLOT = "preview:relay";
const enc = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
const validKey = key => typeof key === "string" && /^[a-f0-9]{64}$/.test(key);
async function signingKey(key) {
  return crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function sign(key, body) {
  return hex(await crypto.subtle.sign("HMAC", await signingKey(key), enc.encode(body)));
}
export async function callbackKey(secret) {
  if (!validKey(secret)) throw new Error("Missing scoped preview credential");
  return sign(secret, "preview-live-relay-v1");
}

function originFor(name, subdomain) {
  const [tenant] = JSON.parse(name);
  if (!/^pr[1-9]\d{0,6}$/.test(tenant) || typeof subdomain !== "string" ||
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain)) return null;
  return "https://context-mcp-" + tenant + "." + subdomain + ".workers.dev";
}

export async function rememberCallback(name, storage, request) {
  const key = request.headers.get("x-preview-callback-key");
  const subdomain = request.headers.get("x-preview-callback-subdomain");
  if (!validKey(key) || !originFor(name, subdomain)) return null;
  const previous = await storage.get(SLOT);
  if (previous?.key !== key || previous.subdomain !== subdomain) await storage.put(SLOT, { key, subdomain });
  const clean = new Request(request);
  clean.headers.delete("x-preview-callback-key");
  clean.headers.delete("x-preview-callback-subdomain");
  return clean;
}

export async function authorizePreviewRelay(name, storage, input, send = fetch) {
  const denied = { sender: false, recipients: new Set() };
  try {
    const { key, subdomain } = await storage.get(SLOT);
    const origin = originFor(name, subdomain);
    if (!origin || !validKey(key)) return denied;
    const body = JSON.stringify({ at: Date.now(), input });
    const response = await send(origin + RELAY_PATH, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(5000), body,
      headers: { "x-preview-signature": await sign(key, body) },
    });
    if (response.status !== 200) return denied;
    const result = await response.json();
    if (result.sender !== true || !Array.isArray(result.recipients)) return denied;
    const allowed = new Set(result.recipients);
    return { sender: true, recipients: new Set(input.recipients.map(r => r.id).filter(id => allowed.has(id))) };
  } catch {
    return denied;
  }
}

export async function handleRelay(request, env, authorize) {
  const refused = () => new Response(null, { status: 403 });
  const signature = request.headers.get("x-preview-signature");
  if (!env.PREVIEW_PRESENCE || request.method !== "POST" || !validKey(signature) ||
      !validKey(env.GATEWAY_SECRET)) return refused();
  try {
    const body = await request.text();
    const key = await signingKey(await callbackKey(env.GATEWAY_SECRET));
    const bytes = Uint8Array.from(signature.match(/../g), pair => parseInt(pair, 16));
    if (!await crypto.subtle.verify("HMAC", key, bytes, enc.encode(body))) return refused();
    const { at, input } = JSON.parse(body);
    if (!Number.isSafeInteger(at) || Math.abs(Date.now() - at) > 15000) return refused();
    const result = await authorize(env, input);
    return Response.json({ sender: result.sender, recipients: [...result.recipients] },
      { headers: { "cache-control": "no-store" } });
  } catch {
    return refused();
  }
}
