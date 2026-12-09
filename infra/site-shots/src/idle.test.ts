import { describe, expect, it } from "vitest";
import { BrowseLedger } from "./browserUseLedger";
import { browseOnBrowserUse } from "./browserUseRoute";
import { SESSION, driveOk, kv, ledgerEnv, vendor } from "./browserUseTestKit";
import { HOLD_MS, IDLE_MS, IdleTimer, RETRY_MS, touchIdle, type IdleNamespace, type IdleStorage } from "./idle";

const OWNER = "a".repeat(64);
const OTHER = "b".repeat(64);

function fakeStorage() {
  const data = new Map<string, unknown>();
  let alarm: number | null = null;
  const storage: IdleStorage = {
    async get<T>(key: string) {
      return data.get(key) as T | undefined;
    },
    async put(key, value) {
      data.set(key, value);
    },
    async delete(key) {
      return data.delete(key);
    },
    async deleteAll() {
      data.clear();
    },
    async getAlarm() {
      return alarm;
    },
    async setAlarm(at) {
      alarm = at;
    },
  };
  return { storage, data, alarm: () => alarm, clearAlarm: () => (alarm = null) };
}

/** The Browser Use release the Durable Object hands the timer, recording whose browser it stopped. */
function releases(fail = false) {
  const stopped: string[] = [];
  const release = async (owner: string) => {
    if (fail) throw new Error("vendor down");
    stopped.push(owner);
  };
  return { stopped, release };
}

describe("Tex's browser ends five minutes after its last use", () => {
  it("sets the end five minutes from each use, keeping the owner tag and nothing else", async () => {
    const store = fakeStorage();
    let now = 1_000_000;
    const timer = new IdleTimer(store.storage, releases().release, () => now);
    await timer.touch(OWNER);
    expect(store.alarm()).toBe(1_000_000 + IDLE_MS);
    now += 4 * 60 * 1000;
    await timer.touch(OWNER);
    expect(store.alarm()).toBe(now + IDLE_MS);
    expect([...store.data.keys()].sort()).toEqual(["owner", "until"]);
    expect(IDLE_MS).toBe(5 * 60 * 1000);
  });

  it("releases only this person's browser when the alarm fires, then forgets them", async () => {
    const store = fakeStorage();
    const { stopped, release } = releases();
    let now = 0;
    const timer = new IdleTimer(store.storage, release, () => now);
    await timer.touch(OWNER);
    now += IDLE_MS;
    store.clearAlarm(); // the runtime clears the alarm it is running
    await timer.alarm();
    expect(stopped).toEqual([OWNER]);
    expect(store.data.size).toBe(0);
  });

  it("keeps a browser used since the alarm was set, even when an old alarm runs again", async () => {
    const store = fakeStorage();
    const { stopped, release } = releases();
    let now = 0;
    const timer = new IdleTimer(store.storage, release, () => now);
    await timer.touch(OWNER);
    now += IDLE_MS - 1000;
    await timer.touch(OWNER); // used just before the first deadline
    const deadline = now + IDLE_MS;
    now += 1000;
    store.clearAlarm(); // the first alarm, delivered (again) with getAlarm saying nothing
    await timer.alarm();
    expect(stopped).toEqual([]);
    expect(store.alarm()).toBe(deadline);
    expect(store.data.get("owner")).toBe(OWNER);
  });

  it("keeps its state and asks again in a minute when the vendor cannot be asked", async () => {
    const store = fakeStorage();
    let now = 0;
    const timer = new IdleTimer(store.storage, releases(true).release, () => now);
    await timer.touch(OWNER);
    now += IDLE_MS;
    store.clearAlarm();
    await timer.alarm();
    expect(store.data.get("owner")).toBe(OWNER);
    expect(store.alarm()).toBe(now + RETRY_MS);
  });

  it("arms the next try before asking the vendor, so a handler cut off mid-call still retries", async () => {
    const store = fakeStorage();
    let now = 0;
    let armedDuringRelease: number | null = null;
    const hanging = async () => {
      armedDuringRelease = store.alarm();
      await new Promise<void>(() => {});
    };
    const timer = new IdleTimer(store.storage, hanging, () => now);
    await timer.touch(OWNER);
    now += IDLE_MS;
    store.clearAlarm();
    void timer.alarm();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(armedDuringRelease).toBe(now + RETRY_MS);
  });

  it("releases with no touch let in", async () => {
    const store = fakeStorage();
    const order: string[] = [];
    const exclusive = async <T,>(fn: () => Promise<T>) => {
      order.push("lock");
      const out = await fn();
      order.push("unlock");
      return out;
    };
    let now = 0;
    const timer = new IdleTimer(store.storage, async () => void order.push("release"), () => now, exclusive);
    await timer.touch(OWNER);
    now += IDLE_MS;
    store.clearAlarm();
    await timer.alarm();
    expect(order).toEqual(["lock", "release", "unlock"]);
  });

  it("never fails a step when the timer cannot be reached", async () => {
    const broken: IdleNamespace = {
      idFromName: () => ({}) as DurableObjectId,
      get: () => ({ touch: async () => Promise.reject(new Error("overloaded")) }),
    };
    await expect(touchIdle(broken, OWNER)).resolves.toBeUndefined();
    await expect(touchIdle(undefined, OWNER)).resolves.toBeUndefined();
  });
});

describe("a browser is held fifteen minutes while Tex waits on the person", () => {
  const recording = () => {
    const touched: Array<{ owner: string; ms: number | undefined }> = [];
    const namespace: IdleNamespace = {
      idFromName: (name) => ({ name }) as unknown as DurableObjectId,
      get: () => ({ touch: async (owner, ms) => void touched.push({ owner, ms }) }),
    };
    return { touched, namespace };
  };

  it("holds to fifteen minutes, and a step or a look during the hold never brings the end closer", async () => {
    const store = fakeStorage();
    let now = 1_000_000;
    const timer = new IdleTimer(store.storage, releases().release, () => now);
    await timer.touch(OWNER, HOLD_MS);
    expect(store.alarm()).toBe(1_000_000 + HOLD_MS);
    now += 60 * 1000;
    await timer.touch(OWNER);
    expect(store.alarm()).toBe(1_000_000 + HOLD_MS);
    // Past the hold, a step is five minutes again.
    now = 1_000_000 + HOLD_MS + 1;
    await timer.touch(OWNER);
    expect(store.alarm()).toBe(now + IDLE_MS);
    expect(HOLD_MS).toBe(15 * 60 * 1000);
  });

  it("holds the owner's running browser on /browse/hold, and nobody else's", async () => {
    const { touched, namespace } = recording();
    const book = new BrowseLedger(kv());
    const env = { ...ledgerEnv(book), BROWSER_IDLE: namespace };
    await browseOnBrowserUse(env, "/browse", { owner: OWNER, steps: [{ do: "read" }] }, vendor().fetcher, driveOk);
    touched.length = 0;
    const mine = await browseOnBrowserUse(env, "/browse/hold", { owner: OWNER }, vendor().fetcher, driveOk);
    expect(await mine.json()).toEqual({ held: true });
    const theirs = await browseOnBrowserUse(env, "/browse/hold", { owner: OTHER }, vendor().fetcher, driveOk);
    expect(await theirs.json()).toEqual({ held: false });
    expect(touched).toEqual([{ owner: OWNER, ms: HOLD_MS }]);
    expect((await book.recall(OWNER))?.id).toBe(SESSION);
  });

  it("refuses a hold with no owner tag", async () => {
    const { touched, namespace } = recording();
    const response = await browseOnBrowserUse({ ...ledgerEnv(new BrowseLedger(kv())), BROWSER_IDLE: namespace }, "/browse/hold", {}, vendor().fetcher, driveOk);
    expect(response.status).toBe(400);
    expect(touched).toEqual([]);
  });

  it("holds a browser being handed to the person, and only five minutes for an ordinary step", async () => {
    const { touched, namespace } = recording();
    const env = { ...ledgerEnv(new BrowseLedger(kv())), BROWSER_IDLE: namespace };
    await browseOnBrowserUse(env, "/browse", { owner: OWNER, steps: [{ do: "read" }], handoff: true }, vendor().fetcher, driveOk);
    await browseOnBrowserUse(env, "/browse", { owner: OWNER, steps: [{ do: "read" }] }, vendor().fetcher, driveOk);
    expect(touched.map((t) => t.ms)).toEqual([HOLD_MS, IDLE_MS]);
  });
});

describe("the person's own view counts as use", () => {
  it("touches the timer before looking the browser up, so a release under way finishes first", async () => {
    const { viewBrowser } = await import("./view");
    const order: string[] = [];
    const namespace: IdleNamespace = {
      idFromName: (name) => ({ name }) as unknown as DurableObjectId,
      get: () => ({ touch: async () => void order.push("touch") }),
    };
    const book = new BrowseLedger(kv());
    const recall = book.recall.bind(book);
    book.recall = async (owner: string) => {
      order.push("lookup");
      return await recall(owner);
    };
    const response = await viewBrowser({ ...ledgerEnv(book), BROWSER_IDLE: namespace }, "/view/frame", { owner: OWNER }, vendor().fetcher);
    expect(await response.json()).toEqual({ running: false });
    expect(order).toEqual(["touch", "lookup"]);
  });
});
