/**
 * Alerts on this iPhone (SUPA-376, `docs/decisions/communications/phone-alerts.md`): what the Settings row says, and
 * the two things it does. The gateway keeps the phone's address for whoever is signed in; nothing is kept here, so the
 * row says On only when both the iPhone and the gateway say so at that moment. Free of React and of the native module,
 * which `phone.ts` holds.
 */

/** What an ask of the gateway came back with, or null where none came. */
export type PhonesAnswer = { status: number; body: unknown } | null;
/** `POST /files/phones` as the person signed in. */
export type AskPhones = (body: Record<string, string>) => Promise<PhonesAnswer>;

export interface Permission {
  allowed: boolean;
  canAskAgain: boolean;
}
/** The iPhone's half. */
export interface Phone {
  permission(): Promise<Permission>;
  /** The iPhone's own question. Asked only on Turn on. */
  request(): Promise<Permission>;
  /** The address alerts are sent to. A secret: whoever has it can send to this phone, so it is never logged or kept. */
  address(): Promise<string>;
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

/** One yes-or-no field of a 200 answer, or null for anything else. */
function said(answer: PhonesAnswer, field: "saved" | "removed"): boolean | null {
  const value = answer?.status === 200 ? (answer.body as Record<string, unknown> | null)?.[field] : undefined;
  return typeof value === "boolean" ? value : null;
}

/** What is true now. `checking` where it couldn't be learned: ask again, and claim nothing meanwhile. */
export async function readAlerts(phone: Phone, ask: AskPhones): Promise<RowState> {
  try {
    const { allowed, canAskAgain } = await within(phone.permission());
    if (!allowed) return canAskAgain ? "off" : "blocked";
    const saved = said(await ask({ state: await within(phone.address()) }), "saved");
    return saved === null ? "checking" : saved ? "on" : "off";
  } catch {
    return "checking";
  }
}

/** Called only from the person's press. Saves the phone at once, not at the next launch. */
export async function turnOnAlerts(phone: Phone, ask: AskPhones): Promise<RowState> {
  try {
    let permission = await within(phone.permission());
    // Not `within`: the iPhone's question waits as long as the person does.
    if (!permission.allowed && permission.canAskAgain) permission = await phone.request();
    if (!permission.allowed) return "blocked";
    const address = await within(phone.address());
    return said(await ask({ save: address, platform: "ios" }), "saved") === true ? "on" : "failed";
  } catch {
    return "failed";
  }
}

/** The save made as the app opens, while it runs. */
let refreshing: Promise<unknown> | null = null;

/** Off only once the gateway says the address is gone. */
export async function turnOffAlerts(phone: Phone, ask: AskPhones): Promise<RowState> {
  try {
    // A save on its way would land after this and turn it on again.
    if (refreshing !== null) await within(refreshing);
    return said(await ask({ remove: await within(phone.address()) }), "removed") === true ? "off" : "stillOn";
  } catch {
    return "stillOn";
  }
}

/** The app opened on a phone that gets alerts: saved again, because one not opened for 30 days stops getting them. */
export async function keepAlerts(phone: Phone, ask: AskPhones): Promise<void> {
  const refresh = (async () => {
    if ((await readAlerts(phone, ask)) === "on") await turnOnAlerts(phone, ask);
  })();
  refreshing = refresh;
  try {
    await refresh;
  } finally {
    if (refreshing === refresh) refreshing = null;
  }
}
