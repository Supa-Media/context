import creditRest from "../../../shared/src/models/creditRest.cjs";

/** Private, per-preview inventory for reclaiming pooled Durable Object storage. */
export const GATEWAY_BINDINGS = Object.freeze([
  "LIVE_TICKET",
  "GMAIL_PUSH_MAILBOX",
  "SEARCH_QUALITY_KEY",
  "SEARCH_TEST_SET",
  "CREDIT_REST",
  "PRESENCE_ROOM",
]);
export const POOL_BINDINGS = Object.freeze([...GATEWAY_BINDINGS, "EMULATORS"]);

const TENANT_PATTERN = /^pr([1-9][0-9]{0,6})$/;
const REPO = "Supa-Media/context";
const DAY = 86_400_000;
const RETRY = 300_000;
const BATCH = 16;
const OBJECT_PREFIX = "object:";

export function physicalName(tenant, name, generation = 0) {
  return JSON.stringify(generation === 0 ? [tenant, name] : [tenant, generation, name]);
}

function validObject(binding, name) {
  return POOL_BINDINGS.includes(binding) && typeof name === "string" && name.length > 0 && name.length <= 200 &&
    (binding !== "EMULATORS" || name === "all") &&
    (binding !== "CREDIT_REST" || name === creditRest.CREDIT_REST_OBJECT);
}

async function hasPullState(number, state, fetchImpl) {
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
    return pull?.number === number && pull?.base?.repo?.full_name === REPO && pull?.state === state;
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

    // Index the object and capture its generation in the same transaction as admission.
    const register = async (tx, generation) => {
      const key = OBJECT_PREFIX + JSON.stringify([binding, name]);
      if (!(await tx.get(key))) await tx.put(key, { binding, name });
      if (await tx.getAlarm() === null) await tx.setAlarm(this.now() + DAY);
      return new Response(null, { status: 204, headers: { "x-preview-generation": String(generation) } });
    };
    const initial = await this.storage.transaction(async (tx) => {
      const generation = (await tx.get("generation")) ?? 0;
      if (!(await tx.get("revoked"))) return { response: await register(tx, generation) };

      // An old registry signaled successful completion by removing the alarm.
      const completed = (await tx.get("purged")) === generation ||
        (generation === 0 && await tx.getAlarm() === null &&
          (await tx.list({ prefix: OBJECT_PREFIX, limit: 1 })).size === 0);
      return { generation, completed };
    });

    if (initial.response) return initial.response;
    if (!initial.completed || initial.generation === Number.MAX_SAFE_INTEGER ||
        !(await hasPullState(this.number, "open", this.fetchImpl))) {
      return new Response(null, { status: 410 });
    }

    return this.storage.transaction(async (tx) => {
      const current = (await tx.get("generation")) ?? 0;
      const revoked = await tx.get("revoked");
      const next = initial.generation + 1;
      if (!revoked && current === next) return register(tx, current);
      if (!revoked || current !== initial.generation) return new Response(null, { status: 410 });

      await tx.put("generation", next);
      await tx.delete("revoked");
      await tx.delete("purged");
      return register(tx, next);
    });
  }

  async alarm() {
    if (!this.number) return;
    // Keep the next attempt durable across an interruption during a network request.
    const lifecycle = await this.storage.transaction(async (tx) => {
      const generation = (await tx.get("generation")) ?? 0;
      if ((await tx.get("purged")) === generation) return null;
      await tx.setAlarm(this.now() + RETRY);
      return { generation, revoked: await tx.get("revoked") };
    });
    if (!lifecycle) return;
    const { generation, revoked } = lifecycle;
    if (!revoked) {
      const closed = await hasPullState(this.number, "closed", this.fetchImpl);
      const proceed = await this.storage.transaction(async (tx) => {
        if (((await tx.get("generation")) ?? 0) !== generation) return false;
        if (closed) await tx.put("revoked", true);
        else await tx.setAlarm(this.now() + DAY);
        return closed;
      });
      if (!proceed) return;
    }

    const startAfter = (await this.storage.get("cursor")) ?? OBJECT_PREFIX;
    const entries = await this.storage.list({ prefix: OBJECT_PREFIX, startAfter, limit: BATCH });
    for (const [key, { binding, name }] of entries) {
      if (await this.purge(binding, name, generation)) await this.storage.delete(key);
      await this.storage.put("cursor", key);
    }
    if (entries.size === BATCH) return;

    // Wrap back for any failed entries left by earlier batches.
    await this.storage.transaction(async (tx) => {
      await tx.delete("cursor");
      if ((await tx.list({ prefix: OBJECT_PREFIX, limit: 1 })).size === 0) {
        await tx.put("purged", generation);
        await tx.deleteAlarm();
      }
    });
  }

  async purge(binding, name, generation) {
    if (!validObject(binding, name)) return false;
    try {
      const stub = this.env[binding].getByName(physicalName(this.tenant, name, generation), { locationHint: "enam" });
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
