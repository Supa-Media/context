/** Private, per-preview inventory for reclaiming pooled Durable Object storage. */
export const GATEWAY_BINDINGS = Object.freeze([
  "LIVE_TICKET",
  "GMAIL_PUSH_MAILBOX",
  "SEARCH_QUALITY_KEY",
  "SEARCH_TEST_SET",
]);
export const POOL_BINDINGS = Object.freeze([...GATEWAY_BINDINGS, "EMULATORS"]);

const TENANT_PATTERN = /^pr([1-9][0-9]{0,6})$/;
const REPO = "Supa-Media/context";
const DAY = 86_400_000;
const RETRY = 300_000;
const BATCH = 16;
const OBJECT_PREFIX = "object:";

export function physicalName(tenant, name) {
  return JSON.stringify([tenant, name]);
}

function validObject(binding, name) {
  return POOL_BINDINGS.includes(binding) && typeof name === "string" && name.length > 0 && name.length <= 200 &&
    (binding !== "EMULATORS" || name === "all");
}

async function isClosed(number, fetchImpl) {
  try {
    const response = await fetchImpl(`https://api.github.com/repos/${REPO}/pulls/${number}`, {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "context-preview-pool",
      },
    });
    if (!response.ok) return false;
    const pull = await response.json();
    return pull?.number === number && pull?.base?.repo?.full_name === REPO && pull?.state === "closed";
  } catch {
    return false;
  }
}

export class Registry {
  constructor(state, env, { fetchImpl = fetch, now = Date.now } = {}) {
    this.tenant = state.id.name;
    this.number = Number(TENANT_PATTERN.exec(this.tenant)?.[1]);
    this.storage = state.storage;
    this.env = env;
    this.fetchImpl = fetchImpl;
    this.now = now;
  }

  async fetch(request) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const { binding, name } = (await request.json().catch(() => null)) ?? {};
    if (!this.number || !validObject(binding, name)) return new Response(null, { status: 400 });

    // Serialize admission against revocation. The index must survive once a request is admitted.
    const admitted = await this.storage.transaction(async (tx) => {
      if (await tx.get("revoked")) return false;
      const key = OBJECT_PREFIX + JSON.stringify([binding, name]);
      if (!(await tx.get(key))) await tx.put(key, { binding, name });
      if (await tx.getAlarm() === null) await tx.setAlarm(this.now() + DAY);
      return true;
    });
    return new Response(null, { status: admitted ? 204 : 410 });
  }

  async alarm() {
    if (!this.number) return;
    // Keep the next attempt durable across an interruption during a network request.
    await this.storage.setAlarm(this.now() + RETRY);
    if (!(await this.storage.get("revoked"))) {
      if (!(await isClosed(this.number, this.fetchImpl))) {
        await this.storage.setAlarm(this.now() + DAY);
        return;
      }
      await this.storage.transaction(async (tx) => tx.put("revoked", true));
    }

    const startAfter = (await this.storage.get("cursor")) ?? OBJECT_PREFIX;
    const entries = await this.storage.list({ prefix: OBJECT_PREFIX, startAfter, limit: BATCH });
    for (const [key, { binding, name }] of entries) {
      if (await this.purge(binding, name)) await this.storage.delete(key);
      await this.storage.put("cursor", key);
    }
    if (entries.size === BATCH) return;

    // Wrap back for any failed entries left by earlier batches.
    await this.storage.delete("cursor");
    if ((await this.storage.list({ prefix: OBJECT_PREFIX, limit: 1 })).size === 0) {
      await this.storage.deleteAlarm();
    }
  }

  async purge(binding, name) {
    if (!validObject(binding, name)) return false;
    try {
      const stub = this.env[binding].getByName(physicalName(this.tenant, name), { locationHint: "enam" });
      const response = await stub.fetch("https://pool.invalid/purge", {
        method: "DELETE",
        headers: { "x-preview-purge": "1" },
      });
      return response.status === 204;
    } catch {
      return false;
    }
  }
}
