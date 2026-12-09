import { describe, expect, it, vi } from "vitest";
import { BrowseLedger } from "./browserUseLedger";
import { browseOnBrowserUse } from "./browserUseRoute";
import { driveOk, kv, ledgerEnv, vendor } from "./browserUseTestKit";
import { IdleTimer, type IdleNamespace, type IdleStorage } from "./idle";
import { LEASE_MS, RUN_LEASE_MS, claimLease, holderOf } from "./lease";

const OWNER = "a".repeat(64);
const JOB = "job-pass-one-0001";
const TURN = "chat-turn-two-0002";

function fakeStorage() {
  const data = new Map<string, unknown>();
  const storage: IdleStorage = {
    get: async <T>(key: string) => data.get(key) as T | undefined,
    put: async (key, value) => void data.set(key, value),
    delete: async (key) => data.delete(key),
    deleteAll: async () => data.clear(),
    getAlarm: async () => null,
    setAlarm: async () => undefined,
  };
  return { storage, data };
}

/** One real IdleTimer behind a namespace, as the Durable Object would be. */
function oneObject(now: () => number) {
  const store = fakeStorage();
  const timer = new IdleTimer(store.storage, null, now);
  const namespace: IdleNamespace = {
    idFromName: (name) => ({ name }) as unknown as DurableObjectId,
    get: () => ({
      touch: (owner, ms) => timer.touch(owner, ms),
      claim: (holder, ms) => timer.claim(holder, ms),
      release: (holder) => timer.release(holder),
    }),
  };
  return { timer, namespace, store };
}

describe("the browser lease: one driver at a time", () => {
  it("is taken when free, refreshed by its own holder, and refused to another live holder", async () => {
    let now = 1_000;
    const { timer } = oneObject(() => now);
    expect(await timer.claim(JOB, LEASE_MS)).toMatchObject({ ok: true });
    now += 60_000;
    expect(await timer.claim(JOB, LEASE_MS)).toMatchObject({ ok: true });
    expect(await timer.claim(TURN, LEASE_MS)).toEqual({ ok: false, leftMs: LEASE_MS });
  });

  it("frees itself when its holder never comes back", async () => {
    let now = 0;
    const { timer } = oneObject(() => now);
    await timer.claim(JOB, LEASE_MS);
    now += LEASE_MS + 1;
    expect(await timer.claim(TURN, LEASE_MS)).toMatchObject({ ok: true });
    expect(await timer.claim(JOB, LEASE_MS)).toMatchObject({ ok: false });
  });

  it("is let go only by its own holder", async () => {
    const { timer } = oneObject(() => 0);
    await timer.claim(JOB, LEASE_MS);
    expect(await timer.release(TURN)).toBe(false);
    expect(await timer.claim(TURN, LEASE_MS)).toMatchObject({ ok: false });
    expect(await timer.release(JOB)).toBe(true);
    expect(await timer.claim(TURN, LEASE_MS)).toMatchObject({ ok: true });
  });

  it("claims inside the object's exclusive section", async () => {
    const order: string[] = [];
    const store = fakeStorage();
    const exclusive = async <T>(fn: () => Promise<T>) => {
      order.push("lock");
      const out = await fn();
      order.push("unlock");
      return out;
    };
    const timer = new IdleTimer(store.storage, null, () => 0, exclusive);
    await timer.claim(JOB, LEASE_MS);
    await timer.release(JOB);
    expect(order).toEqual(["lock", "unlock", "lock", "unlock"]);
  });

  it("reads only a holder id, and nothing else, from a request", () => {
    expect(holderOf({ holder: JOB })).toBe(JOB);
    expect(holderOf({ holder: "x" })).toBeNull();
    expect(holderOf({ holder: "../../etc" })).toBeNull();
    expect(holderOf({})).toBeNull();
  });

  it("runs every call when the object cannot be reached or is not bound", async () => {
    const broken: IdleNamespace = {
      idFromName: () => ({}) as DurableObjectId,
      get: () => ({ touch: async () => undefined, claim: async () => Promise.reject(new Error("overloaded")) }),
    };
    expect(await claimLease(broken, OWNER, JOB, LEASE_MS)).toEqual({ busy: false });
    expect(await claimLease(undefined, OWNER, JOB, LEASE_MS)).toEqual({ busy: false });
  });
});

describe("/browse with a holder", () => {
  /** A fresh ledger per test, so one test's kept browser is not the next one's. */
  const envWith = (namespace: IdleNamespace) => ({ ...ledgerEnv(new BrowseLedger(kv())), BROWSER_IDLE: namespace });
  const browse = (env: ReturnType<typeof envWith>, holder: string | null, api = vendor(), path = "/browse") =>
    browseOnBrowserUse(env, path, { owner: OWNER, steps: [{ do: "read" }], ...(holder ? { holder } : {}) }, api.fetcher, driveOk);

  it("answers 409 busy and runs nothing while another holder drives the browser", async () => {
    const { namespace } = oneObject(() => 0);
    const env = envWith(namespace);
    await browse(env, JOB);
    const api = vendor();
    const response = await browse(env, TURN, api);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ busy: true });
    expect(api.calls).toEqual([]);
  });

  it("keeps the browser ninety seconds past a step, then frees it", async () => {
    let now = 0;
    const { namespace, store } = oneObject(() => now);
    const env = envWith(namespace);
    await browse(env, JOB);
    expect(store.data.get("lease")).toEqual({ holder: JOB, until: LEASE_MS });
    now += LEASE_MS + 1;
    expect((await browse(env, TURN)).status).not.toBe(409);
  });

  it("holds the browser for the run while a call is under way", async () => {
    const { namespace, store } = oneObject(() => 0);
    let during: unknown = null;
    const env = envWith(namespace);
    await browseOnBrowserUse(env, "/browse", { owner: OWNER, steps: [{ do: "read" }], holder: JOB }, vendor().fetcher, async (...args) => {
      during = store.data.get("lease");
      void args;
      return await driveOk();
    });
    expect(during).toEqual({ holder: JOB, until: RUN_LEASE_MS });
  });

  it("lets the next holder in at once after /browse/release", async () => {
    const { namespace } = oneObject(() => 0);
    const env = envWith(namespace);
    await browse(env, JOB);
    const released = await browseOnBrowserUse(env, "/browse/release", { owner: OWNER, holder: JOB }, vendor().fetcher, driveOk);
    expect(await released.json()).toEqual({ released: true });
    expect((await browse(env, TURN)).status).not.toBe(409);
  });

  it("runs a call with no holder as before, neither taking nor checking the lease", async () => {
    const { namespace, store } = oneObject(() => 0);
    const env = envWith(namespace);
    await browse(env, JOB);
    const api = vendor();
    expect((await browse(env, null, api)).status).not.toBe(409);
    expect(api.calls.length).toBeGreaterThan(0);
    expect(store.data.get("lease")).toMatchObject({ holder: JOB });
  });

  it("is short: a holder that died is gone ninety seconds after its last step, never minutes", () => {
    expect(LEASE_MS).toBe(90_000);
    // Longer than the gateway lets one browse call take, and no more than a few minutes.
    expect(RUN_LEASE_MS).toBeGreaterThan(160_000);
    expect(RUN_LEASE_MS).toBeLessThanOrEqual(3 * 60_000);
  });

  it("logs the lease changing hands by owner tag and holder, and nothing else", async () => {
    let now = 0;
    const { namespace } = oneObject(() => now);
    const env = envWith(namespace);
    const lines: Array<Record<string, unknown>> = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(JSON.parse(line)));
    try {
      await browse(env, JOB);
      await browse(env, TURN);
      now += LEASE_MS + 1;
      await browse(env, TURN);
      await browseOnBrowserUse(env, "/browse/release", { owner: OWNER, holder: TURN }, vendor().fetcher, driveOk);
    } finally {
      spy.mockRestore();
    }
    const leases = lines.filter((line) => line.event === "site_shots_lease");
    expect(leases).toEqual([
      { event: "site_shots_lease", outcome: "taken", owner: OWNER, holder: JOB },
      { event: "site_shots_lease", outcome: "refused", owner: OWNER, holder: TURN },
      { event: "site_shots_lease", outcome: "expired_taken", owner: OWNER, holder: TURN },
      { event: "site_shots_lease", outcome: "released", owner: OWNER, holder: TURN },
    ]);
  });
});
