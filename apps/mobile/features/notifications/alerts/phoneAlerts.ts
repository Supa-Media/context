/**
 * Alerts on this iPhone (SUPA-376, `docs/decisions/communications/phone-alerts.md`): what the Settings row says, and
 * the two things it does. The gateway keeps the phone's address for whoever is signed in, so the row says On only when
 * both the iPhone and the gateway say so at that moment. Free of React and of the native module, which `phone.ts` holds.
 *
 * The iPhone keeps one thing itself: the address it was turned on with (`Kept`), until alerts are off. Without one the
 * app never makes an address, so nobody who didn't press Turn on has theirs given to Expo. And when a sign-out never
 * reached our server, it is how the next person to sign in here ends the last one's alerts (`freeThisPhone`).
 */

/** What an ask of the gateway came back with, or null where none came. */
export type PhonesAnswer = { status: number; body: unknown } | null;
/** `POST /files/phones` as the person signed in. */
export type AskPhones = (body: Record<string, string>) => Promise<PhonesAnswer>;

export interface Permission {
  allowed: boolean;
  canAskAgain: boolean;
}
/** What this iPhone remembers while alerts are on. `left` once nobody is signed in: the next person frees the phone. */
export interface Kept {
  address: string;
  left?: true;
}
/** The iPhone's half. */
export interface Phone {
  permission(): Promise<Permission>;
  /** The iPhone's own question. Asked only on Turn on. */
  request(): Promise<Permission>;
  /** The address alerts are sent to. A secret: whoever has it can send to this phone, so it is never logged. */
  address(): Promise<string>;
  /** Fails when it couldn't be read, which is never the same as nothing kept. */
  kept(): Promise<Kept | null>;
  keep(kept: Kept | null): Promise<void>;
  /** Shows nothing more here, and stops Expo's library giving the address out again when the app opens. */
  quiet(): Promise<void>;
}

/**
 * `checking` is no answer yet, which is never shown as Off. `stillOn` is a Turn off that didn't finish: alerts are
 * still coming, so the way to stop them stays.
 */
export type RowState = "checking" | "off" | "turningOn" | "on" | "turningOff" | "blocked" | "failed" | "stillOn";

const WAIT_MS = 15_000;

/** `work`, or a rejection once it has taken longer than a press should wait. */
export async function within<T>(work: Promise<T>, ms = WAIT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("No answer in time")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** One change to this phone at a time, in the order asked: a save still on its way never lands after a Turn off or a sign-out. */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work, work);
  last = mine.catch(() => {});
  return mine;
}

/** One yes-or-no field of a 200 answer, or null for anything else. */
function said(answer: PhonesAnswer, field: "saved" | "removed"): boolean | null {
  const value = answer?.status === 200 ? (answer.body as Record<string, unknown> | null)?.[field] : undefined;
  return typeof value === "boolean" ? value : null;
}

/**
 * What is true now, once any change under way has ended: a Turn on still running is not Off to a page opened meanwhile.
 * `checking` where it couldn't be learned: ask again, and claim nothing.
 */
export async function readAlerts(phone: Phone, ask: AskPhones): Promise<RowState> {
  for (let seen: unknown = null; seen !== last; ) await (seen = last);
  return await read(phone, ask);
}

async function read(phone: Phone, ask: AskPhones): Promise<RowState> {
  try {
    const { allowed, canAskAgain } = await within(phone.permission());
    if (!allowed) return canAskAgain ? "off" : "blocked";
    const kept = await phone.kept();
    if (kept === null || kept.left === true) return "off";
    const saved = said(await ask({ state: kept.address }), "saved");
    return saved === null ? "checking" : saved ? "on" : "off";
  } catch {
    return "checking";
  }
}

async function save(phone: Phone, ask: AskPhones): Promise<RowState> {
  try {
    let permission = await within(phone.permission());
    // Not `within`: the iPhone's question waits as long as the person does.
    if (!permission.allowed && permission.canAskAgain) permission = await phone.request();
    if (!permission.allowed) return "blocked";
    const address = await within(phone.address());
    // Before our server has it, so there is never a phone it alerts that this one has forgotten.
    await phone.keep({ address });
    return said(await ask({ save: address, platform: "ios" }), "saved") === true ? "on" : "failed";
  } catch {
    return "failed";
  }
}

/** Called only from the person's press. Saves the phone at once, not at the next launch. */
export const turnOnAlerts = (phone: Phone, ask: AskPhones): Promise<RowState> => inTurn(() => save(phone, ask));

/** Off only once the gateway says the address is gone. */
export const turnOffAlerts = (phone: Phone, ask: AskPhones): Promise<RowState> =>
  inTurn(async () => {
    try {
      const address = (await phone.kept())?.address ?? (await within(phone.address()));
      if (said(await ask({ remove: address }), "removed") !== true) return "stillOn";
      await phone.keep(null);
      await phone.quiet();
      return "off";
    } catch {
      return "stillOn";
    }
  });

/** The app opened on a phone that gets alerts: saved again, because one not opened for 30 days stops getting them. */
export const keepAlerts = (phone: Phone, ask: AskPhones): Promise<void> =>
  inTurn(async () => {
    if ((await read(phone, ask)) === "on") await save(phone, ask);
  });

/**
 * Nobody is signed in here, so nothing more shows on this iPhone, whether or not our server heard the sign-out: the
 * sign-in library drops that call's failure. Quiet at once, and again after anything that was still on its way.
 */
export async function leaveThisPhone(phone: Phone): Promise<void> {
  await phone.quiet();
  await inTurn(async () => {
    try {
      const kept = await phone.kept();
      if (kept !== null) await phone.keep({ ...kept, left: true });
    } finally {
      await phone.quiet();
    }
  }).catch(() => {});
}

/**
 * Somebody is signed in on a phone the last person left. Our server is told the phone is theirs now, so the last
 * person's alerts end even if their sign-out never reached it. Asked again at the next open until it has answered.
 */
export const freeThisPhone = (phone: Phone, ask: AskPhones): Promise<void> =>
  inTurn(async () => {
    try {
      const kept = await phone.kept();
      if (kept?.left !== true) return;
      if (said(await ask({ remove: kept.address }), "removed") === true) await phone.keep(null);
    } catch {
      // The next open.
    }
  });
