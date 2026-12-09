/**
 * Tex's browser lives five minutes past its last use (Dev2, 2026-10-15):
 * every step Tex runs and every look or tap from the person's
 * `/tex/<handle>` page pushes the end five minutes further out, and a browser
 * nobody touched for five minutes is released. Browser Use bills a browser
 * until it is stopped, so its own `timeout` is only the ceiling and this is
 * what ends a browser early.
 *
 * One Durable Object per person, named by the owner tag, holding that tag,
 * its deadline, the browser's lease (./lease.ts) and an alarm, and nothing
 * else: never the session id, which the Browser Use ledger keeps
 * (./browserUseLedger.ts). Without the binding (a self-hoster, or a test)
 * the vendor's ceiling alone applies.
 */

/** How long a browser outlives its last use. */
export const IDLE_MS = 5 * 60 * 1000;
/**
 * How long a browser is held while Tex waits on the person for something only
 * they can give: a sign-in code, a captcha, a login to save, or a browser
 * handed to them (Dev2, 2026-10-28). A reply inside it lands on the same page,
 * still waiting for the code, instead of a new sign-in from the start. Still
 * under the vendor's fifteen-minute ceiling.
 */
export const HOLD_MS = 15 * 60 * 1000;
/** How soon a release the vendor could not answer is tried again. */
export const RETRY_MS = 60 * 1000;

export interface IdleStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
  deleteAll(): Promise<void>;
  getAlarm(): Promise<number | null>;
  setAlarm(at: number): Promise<void>;
}

/** Who drives the browser, until when (./lease.ts). */
interface Lease {
  holder: string;
  until: number;
}
/** `took`: a free lease, this holder's own refreshed, or one whose holder went quiet past its end. */
export type LeaseAnswer = { ok: true; took: "free" | "refreshed" | "expired" } | { ok: false; leftMs: number };

/** Runs `fn` with no other event let in until it is done (blockConcurrencyWhile). */
export type Exclusive = <T>(fn: () => Promise<T>) => Promise<T>;

/** What the Durable Object does, apart from the runtime so it can be tested. */
export class IdleTimer {
  constructor(
    private storage: IdleStorage,
    /** Stops the Browser Use session kept for this owner. */
    private onRelease: ((owner: string) => Promise<void>) | null = null,
    private now: () => number = Date.now,
    private exclusive: Exclusive = (fn) => fn(),
  ) {}

  /**
   * Never brings the end closer: a step or a look during a hold leaves the
   * hold's end standing, so only time ends a wait on the person.
   */
  async touch(owner: string, ms: number = IDLE_MS): Promise<void> {
    const held = await this.storage.get<number>("until");
    const until = Math.max(this.now() + ms, typeof held === "number" ? held : 0);
    await this.storage.put("owner", owner);
    // The deadline is kept, not read back from the alarm: an alarm can run
    // more than once, and inside its handler getAlarm says nothing of a touch.
    await this.storage.put("until", until);
    await this.storage.setAlarm(until);
  }

  /**
   * Takes the browser's lease for `holder` (./lease.ts): free, run out, or
   * already this holder's, it is theirs until `ms` from now; another live
   * holder's, it is refused with how long that one has left. Atomic: nothing
   * else reaches this object between the read and the write.
   */
  async claim(holder: string, ms: number): Promise<LeaseAnswer> {
    return await this.exclusive(async () => {
      const lease = await this.storage.get<Lease>("lease");
      const now = this.now();
      if (lease && lease.holder !== holder && lease.until > now) return { ok: false, leftMs: lease.until - now };
      await this.storage.put("lease", { holder, until: now + ms });
      return { ok: true, took: !lease ? "free" : lease.holder === holder ? "refreshed" : "expired" };
    });
  }

  /** Lets the lease go, only while `holder` still has it. */
  async release(holder: string): Promise<boolean> {
    return await this.exclusive(async () => {
      const lease = await this.storage.get<Lease>("lease");
      if (!lease || lease.holder !== holder) return false;
      await this.storage.delete("lease");
      return true;
    });
  }

  /**
   * No touch is let in while the browser is released, so a step at the
   * five-minute mark waits, then finds no browser and starts a new one,
   * rather than running on one being released under it. A failed release
   * asks again in a minute, for as long as the vendor is down (the runtime's
   * own retries stop after six): only a released browser ends the timer.
   */
  async alarm(): Promise<void> {
    await this.exclusive(async () => {
      const owner = await this.storage.get<string>("owner");
      // Armed before any call to the vendor, so that even a handler the
      // runtime resets mid-call (after 30 seconds) leaves the next try set.
      await this.storage.setAlarm(this.now() + RETRY_MS);
      // Used since this alarm was set: the browser stays until its own deadline.
      const until = await this.storage.get<number>("until");
      if (typeof until === "number" && until > this.now()) {
        await this.storage.setAlarm(until);
        return;
      }
      try {
        if (owner && this.onRelease) await this.onRelease(owner);
      } catch {
        // The retry armed above stands.
        console.log(JSON.stringify({ event: "site_shots_idle_retry" }));
        return;
      }
      console.log(JSON.stringify({ event: "site_shots_idle_release" }));
      await this.storage.deleteAll();
    });
  }
}

export interface IdleNamespace {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId, options?: { locationHint?: "enam" }): IdleStub;
}

/** The object's methods; the lease's are optional, so a stand-in with only `touch` still works. */
export interface IdleStub {
  touch(owner: string, ms?: number): Promise<void>;
  claim?(holder: string, ms: number): Promise<LeaseAnswer>;
  release?(holder: string): Promise<boolean>;
}

/** The owner's object, placed in eastern North America like every object of ours (decided by the owner, 2026-11-01). The one place this Worker makes a stub. */
export function idleStub(namespace: IdleNamespace, owner: string): IdleStub {
  return namespace.get(namespace.idFromName(owner), { locationHint: "enam" });
}

/**
 * The one Browser Use ledger, placed the same way. Spend and the block log
 * live here, not in the per-person idle object.
 */
export function browserUseLedgerStub<T>(namespace: { idFromName(name: string): DurableObjectId; get(id: DurableObjectId, options?: { locationHint?: "enam" }): T } | undefined): T | null {
  if (!namespace) return null;
  return namespace.get(namespace.idFromName("browser-use"), { locationHint: "enam" });
}

/** Pushes this person's browser's end five minutes out (or `ms`). Never fails the step it rides on. */
export async function touchIdle(namespace: IdleNamespace | undefined, owner: string, ms: number = IDLE_MS): Promise<void> {
  if (!namespace) return;
  try {
    await idleStub(namespace, owner).touch(owner, ms);
  } catch (error) {
    console.log(JSON.stringify({ event: "site_shots_idle_touch_failed", error: error instanceof Error ? error.name : "unknown" }));
  }
}
