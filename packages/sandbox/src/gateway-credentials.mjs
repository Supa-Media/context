import { pathToFileURL } from "node:url";

const CONTROL_PLANE_URL = "CONTROL_PLANE_URL";
const SCOPED_NAMES = ["GATEWAY_SECRET", "AGENT_WORKER_SECRET"];
const ALLOWED_NAMES = new Set([CONTROL_PLANE_URL, ...SCOPED_NAMES]);
const MISSING_WORKER = Symbol("missing worker");

function listSecrets(response) {
  const { result, result_info: page } = response;
  if (!Array.isArray(result) ||
      result.some((secret) => typeof secret?.name !== "string" || secret.name !== secret.name.trim() ||
        !/^[A-Za-z_][A-Za-z0-9_]*$/.test(secret.name) || !["secret_text", "secret_key"].includes(secret.type)) ||
      new Set(result.map(({ name }) => name)).size !== result.length ||
      (page && (page.total_pages > 1 || page.total_count > result.length || page.cursor || page.cursors?.after))) {
    throw new Error("Cloudflare returned an invalid or incomplete preview secret list.");
  }
  return new Map(result.map(({ name, type }) => [name, type]));
}

/** Update only the named preview Worker, before branch code can inherit its old bindings. */
export async function prepareGatewayCredentials(env, fetchImpl = fetch) {
  const { PR: pr, CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = env;
  if (env.PREVIEW_SCOPED_AUTH !== "yes") throw new Error("Gateway secret cleanup requires scoped preview authentication.");
  if (typeof pr !== "string" || pr !== pr.trim() || !/^[1-9][0-9]{0,6}$/.test(pr)) {
    throw new Error("Invalid gateway preview PR.");
  }
  if (account?.length !== 32 || !/^[a-f0-9]{32}$/.test(account) || !token) {
    throw new Error("Cloudflare preview account credentials are required.");
  }

  const scoped = SCOPED_NAMES.map((name) => ({ name, text: env[`SCOPED_${name}`], type: "secret_text" }));
  if (scoped.some(({ text }) => typeof text !== "string" || text.length !== 64 || !/^[a-f0-9]{64}$/.test(text))) {
    throw new Error("Scoped gateway and agent credentials are required.");
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/context-mcp-pr${pr}/secrets`;
  async function cloudflare(method, { name, body, allowMissing = false } = {}) {
    const response = await fetchImpl(name ? `${url}/${name}` : url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    const result = await response.json().catch(() => null);
    if (allowMissing && response.status === 404 && result?.success === false &&
        Array.isArray(result.errors) && result.errors.length === 1 && result.errors[0]?.code === 10007) {
      return MISSING_WORKER;
    }
    if (!response.ok || result?.success !== true) {
      throw new Error(`Cloudflare preview secret ${method} failed (HTTP ${response.status}).`);
    }
    return result;
  }

  const existing = await cloudflare("GET", { allowMissing: true });
  if (existing === MISSING_WORKER) return;
  const names = listSecrets(existing);
  for (const name of names.keys()) {
    if (!ALLOWED_NAMES.has(name)) await cloudflare("DELETE", { name });
  }
  for (const body of scoped) await cloudflare("PUT", { body });

  const final = listSecrets(await cloudflare("GET"));
  if ([...final.keys()].some((name) => !ALLOWED_NAMES.has(name)) ||
      SCOPED_NAMES.some((name) => final.get(name) !== "secret_text") ||
      (names.has(CONTROL_PLANE_URL) && !final.has(CONTROL_PLANE_URL))) {
    throw new Error("Cloudflare did not confirm the expected preview secret bindings.");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  prepareGatewayCredentials(process.env).catch(() => {
    console.error("Preview gateway credential preparation failed.");
    process.exitCode = 1;
  });
}
