/** Alerts on this iPhone, and where a tapped one goes (SUPA-376). Made-up people and ids throughout. */
import { describe, expect, jest, test } from "@jest/globals";
import { resolveAuthRoute, resolveProtectedRoute } from "../features/auth/redirect";
import { alertHref, alertIdFrom, isOnScreen, placeOfAlert, threadOnScreen } from "../features/notifications/alerts/alertPlace";
import { freeThisPhone, keepAlerts, leaveThisPhone, readAlerts, turnOffAlerts, turnOnAlerts, type Kept, type Phone, type PhonesAnswer } from "../features/notifications/alerts/phoneAlerts";

const ADDRESS = "ExponentPushToken[made-up-phone]";
const ID = "0123456789abcdef0123456789abcdef";
const answers = (body: unknown, status = 200) => jest.fn(async (_: Record<string, string>): Promise<PhonesAnswer> => ({ status, body }));
const silent = () => jest.fn(async (_: Record<string, string>): Promise<PhonesAnswer> => null);
/** An iPhone, with alerts turned on there before unless `kept` says otherwise. */
function phone(allowed: boolean, canAskAgain = true, after = true, kept: Kept | null = { address: ADDRESS }) {
  let held = kept;
  return {
    permission: jest.fn(async () => ({ allowed, canAskAgain })),
    request: jest.fn(async () => ({ allowed: after, canAskAgain: false })),
    address: jest.fn(async () => ADDRESS),
    kept: jest.fn(async () => held),
    keep: jest.fn(async (next: Kept | null) => void (held = next)),
    quiet: jest.fn(async () => {}),
  } satisfies Phone;
}

describe("what the row says", () => {
  test("On only when the iPhone allows alerts and the gateway keeps this phone", async () => {
    const ask = answers({ saved: true });
    expect(await readAlerts(phone(true), ask)).toBe("on");
    expect(ask).toHaveBeenCalledWith({ state: ADDRESS });
    expect(await readAlerts(phone(true), answers({ saved: false }))).toBe("off");
    expect(await readAlerts(phone(false, false), ask)).toBe("blocked");
    expect(await readAlerts(phone(false, true), ask)).toBe("off");
  });
  test("reading it never asks the person for permission", async () => {
    const asked = phone(false, true);
    await readAlerts(asked, answers({ saved: true }));
    expect(asked.request).not.toHaveBeenCalled();
    expect(asked.address).not.toHaveBeenCalled();
  });
  test("no answer is never Off", async () => {
    for (const ask of [silent(), answers({ error: "unavailable" }, 503), answers({}), answers(null)]) {
      expect(await readAlerts(phone(true), ask)).toBe("checking");
    }
    const lost = phone(true);
    lost.permission.mockRejectedValue(new Error("no answer"));
    expect(await readAlerts(lost, answers({ saved: true }))).toBe("checking");
  });
  test("what the iPhone kept couldn't be read: not Off, and nothing is asked", async () => {
    const unread = phone(true);
    unread.kept.mockRejectedValue(new Error("storage"));
    const ask = answers({ saved: true });
    expect(await readAlerts(unread, ask)).toBe("checking");
    expect(ask).not.toHaveBeenCalled();
  });
  test("read while a Turn on is under way, it waits for the end of it", async () => {
    const mine = phone(true, true, true, null);
    let save = () => {};
    const ask = jest.fn(async (body: Record<string, string>): Promise<PhonesAnswer> => {
      if ("save" in body) await new Promise<void>((resolve) => (save = resolve));
      return { status: 200, body: { saved: true } };
    });
    const turning = turnOnAlerts(mine, ask);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const said = jest.fn();
    const reading = readAlerts(mine, ask).then((state) => (said(state), state));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(said).not.toHaveBeenCalled();
    save();
    expect(await turning).toBe("on");
    expect(await reading).toBe("on");
  });
  test("where alerts were never turned on, no address is made and nobody is asked", async () => {
    for (const kept of [null, { address: ADDRESS, left: true as const }]) {
      const never = phone(true, true, true, kept);
      const ask = answers({ saved: true });
      expect(await readAlerts(never, ask)).toBe("off");
      await keepAlerts(never, ask);
      expect(never.address).not.toHaveBeenCalled();
      expect(ask).not.toHaveBeenCalled();
    }
  });
});

describe("Turn on and Turn off", () => {
  test("asks, then saves the phone at once", async () => {
    const mine = phone(false);
    const ask = answers({ saved: true });
    expect(await turnOnAlerts(mine, ask)).toBe("on");
    expect(mine.request).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls).toEqual([[{ save: ADDRESS, platform: "ios" }]]);
  });
  test("Don't Allow saves nothing, and an iPhone that already said no isn't asked again", async () => {
    const ask = answers({ saved: true });
    expect(await turnOnAlerts(phone(false, true, false), ask)).toBe("blocked");
    const refused = phone(false, false);
    expect(await turnOnAlerts(refused, ask)).toBe("blocked");
    expect(refused.request).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });
  test("a save that didn't happen is not On", async () => {
    for (const ask of [silent(), answers({ saved: false }), answers({ error: "not_on" }, 409)]) expect(await turnOnAlerts(phone(true), ask)).toBe("failed");
  });
  test("Off only once the address is gone; else alerts are still on", async () => {
    const ask = answers({ removed: true });
    expect(await turnOffAlerts(phone(true), ask)).toBe("off");
    expect(ask).toHaveBeenCalledWith({ remove: ADDRESS });
    for (const failing of [silent(), answers({ removed: false }), answers({}, 503)]) expect(await turnOffAlerts(phone(true), failing)).toBe("stillOn");
  });
  test("a phone service that never answers doesn't hold the button", async () => {
    jest.useFakeTimers();
    try {
      const stuck = phone(true);
      stuck.address.mockImplementation(() => new Promise<string>(() => {}));
      const done = turnOnAlerts(stuck, answers({ saved: true }));
      await jest.advanceTimersByTimeAsync(15_001);
      expect(await done).toBe("failed");
    } finally {
      jest.useRealTimers();
    }
  });
  test("opening the app saves a phone that is on, and never turns one on", async () => {
    const on = answers({ saved: true });
    await keepAlerts(phone(true), on);
    expect(on.mock.calls.map(([body]) => Object.keys(body)[0])).toEqual(["state", "save"]);
    const off = answers({ saved: false });
    await keepAlerts(phone(true), off);
    expect(off.mock.calls.map(([body]) => Object.keys(body)[0])).toEqual(["state"]);
  });
  test("Turn off pressed while the app is still saving the phone is the last word", async () => {
    let save = () => {};
    const heard: string[] = [];
    const ask = jest.fn(async (body: Record<string, string>): Promise<PhonesAnswer> => {
      const act = Object.keys(body)[0]!;
      if (act === "save") await new Promise<void>((resolve) => (save = resolve));
      heard.push(act);
      return { status: 200, body: { saved: true, removed: true } };
    });
    const opening = keepAlerts(phone(true), ask);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const off = turnOffAlerts(phone(true), ask);
    await new Promise((resolve) => setTimeout(resolve, 0));
    save();
    await opening;
    expect(await off).toBe("off");
    expect(heard).toEqual(["state", "save", "remove"]);
  });
});

describe("a phone that changes hands", () => {
  test("nobody signed in: it goes quiet at once, and remembers it was left", async () => {
    const mine = phone(true);
    await leaveThisPhone(mine);
    expect(mine.quiet).toHaveBeenCalled();
    expect(await mine.kept()).toEqual({ address: ADDRESS, left: true });
    const never = phone(true, true, true, null);
    await leaveThisPhone(never);
    expect(await never.kept()).toBeNull();
  });
  test("it goes quiet again even when what was kept can't be read", async () => {
    const mine = phone(true);
    mine.kept.mockRejectedValue(new Error("storage"));
    await leaveThisPhone(mine);
    expect(mine.quiet).toHaveBeenCalledTimes(2);
  });
  test("a save still on its way at sign-out is quieted after it lands", async () => {
    const mine = phone(true);
    let save = () => {};
    const order: string[] = [];
    mine.quiet.mockImplementation(async () => void order.push("quiet"));
    const ask = jest.fn(async (body: Record<string, string>): Promise<PhonesAnswer> => {
      if ("save" in body) await new Promise<void>((resolve) => (save = resolve)).then(() => order.push("saved"));
      return { status: 200, body: { saved: true } };
    });
    const opening = keepAlerts(mine, ask);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const leaving = leaveThisPhone(mine);
    await new Promise((resolve) => setTimeout(resolve, 0));
    save();
    await Promise.all([opening, leaving]);
    expect(order).toEqual(["quiet", "saved", "quiet"]);
    expect(await mine.kept()).toEqual({ address: ADDRESS, left: true });
  });
  test("the next person signed in frees it, once, and makes no address of their own", async () => {
    const left = phone(true, true, true, { address: ADDRESS, left: true });
    for (const failing of [silent(), answers({ error: "unavailable" }, 503)]) {
      await freeThisPhone(left, failing);
      expect(await left.kept()).toEqual({ address: ADDRESS, left: true });
    }
    const ask = answers({ removed: true });
    await freeThisPhone(left, ask);
    await freeThisPhone(left, ask);
    expect(ask.mock.calls).toEqual([[{ remove: ADDRESS }]]);
    expect(await left.kept()).toBeNull();
    expect(left.address).not.toHaveBeenCalled();
  });
  test("it never frees a phone whose own person is still signed in", async () => {
    const ask = answers({ removed: true });
    await freeThisPhone(phone(true), ask);
    expect(ask).not.toHaveBeenCalled();
  });
  test("Turn on pressed while it is being freed comes after it", async () => {
    const left = phone(true, true, true, { address: ADDRESS, left: true });
    const heard: string[] = [];
    const ask = jest.fn(async (body: Record<string, string>): Promise<PhonesAnswer> => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      heard.push(Object.keys(body)[0]!);
      return { status: 200, body: { saved: true, removed: true } };
    });
    const [, on] = await Promise.all([freeThisPhone(left, ask), turnOnAlerts(left, ask)]);
    expect(on).toBe("on");
    expect(heard).toEqual(["remove", "save"]);
    expect(await left.kept()).toEqual({ address: ADDRESS });
  });
  test("Turn off forgets the address and stops it being given out again", async () => {
    const mine = phone(true);
    expect(await turnOffAlerts(mine, answers({ removed: true }))).toBe("off");
    expect(await mine.kept()).toBeNull();
    expect(mine.quiet).toHaveBeenCalledTimes(1);
    const failed = phone(true);
    expect(await turnOffAlerts(failed, silent())).toBe("stillOn");
    expect(await failed.kept()).toEqual({ address: ADDRESS });
    expect(failed.quiet).not.toHaveBeenCalled();
  });
});

describe("where a tap lands", () => {
  const mail = { slug: "harbor", noteId: "doc-1", thread: "doc-1:t_8f2a", kind: "ask", path: "inbox/mail/direct/ada--sam.md" };
  test("a message opens its thread in its own workspace", async () => {
    const ask = answers({ opens: mail });
    expect(await placeOfAlert(ID, ask)).toEqual({ to: "thread", slug: "harbor", thread: "t_8f2a", href: "/mail/harbor/inbox/mail/direct/ada--sam.md?thread=t_8f2a" });
    expect(ask).toHaveBeenCalledWith({ open: ID });
  });
  test("signed out, it signs in first and comes back to the alert", () => {
    const signIn = resolveProtectedRoute({ isLoading: false, isAuthenticated: false }, alertHref(ID), false);
    expect(signIn).toEqual({ action: "redirect", href: `/login?next=${encodeURIComponent(`/alert/${ID}`)}` });
    expect(resolveAuthRoute({ isLoading: false, isAuthenticated: true }, alertHref(ID))).toEqual({ action: "redirect", href: `/alert/${ID}` });
  });
  test("a comment opens the note at the comment", async () => {
    for (const kind of ["mention", "reply"]) {
      const place = await placeOfAlert(ID, answers({ opens: { ...mail, kind, thread: "ab12cd", path: "plans/a b.md" } }));
      expect(place).toEqual({ to: "thread", slug: "harbor", thread: null, href: "/console/@harbor?note=plans%2Fa%20b.md&comment=ab12cd" });
    }
  });
  test("someone else's, taken away and missing are one answer that names nothing", async () => {
    for (const ask of [answers({ opens: null }), answers({ error: "not_on" }, 409), answers({ error: "forbidden" }, 403), answers({ opens: { slug: "harbor" } })]) {
      expect(await placeOfAlert(ID, ask)).toEqual({ to: "gone" });
    }
  });
  test("no answer can be asked again, and isn't called gone", async () => {
    for (const ask of [silent(), answers({}, 503), answers({}, 429)]) expect(await placeOfAlert(ID, ask)).toEqual({ to: "unsure" });
  });
  test("only an alert's own id is one", () => {
    expect(alertIdFrom(ID)).toBe(ID);
    for (const other of [undefined, null, 7, "", "../console", `${ID}0`, ID.toUpperCase()]) expect(alertIdFrom(other)).toBeNull();
  });
  test("no banner for the thread being read, and one for every other", async () => {
    const reading = threadOnScreen("/mail/harbor/inbox/mail/direct/ada--sam", "t_8f2a~1700000000000");
    expect(reading).toEqual({ slug: "harbor", thread: "t_8f2a" });
    expect(await isOnScreen(ID, reading, answers({ opens: mail }))).toBe(true);
    expect(await isOnScreen(ID, { slug: "harbor", thread: "t_0000" }, answers({ opens: mail }))).toBe(false);
    expect(await isOnScreen(ID, { slug: "other", thread: "t_8f2a" }, answers({ opens: mail }))).toBe(false);
    expect(await isOnScreen(ID, reading, silent())).toBe(false);
    const ask = answers({ opens: mail });
    expect(threadOnScreen("/console/@harbor", "t_8f2a")).toBeNull();
    expect(await isOnScreen(ID, null, ask)).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });
});
