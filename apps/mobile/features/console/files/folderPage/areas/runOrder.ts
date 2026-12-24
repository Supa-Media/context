/**
 * A bot's run order as its Setup draws it (SUPA-359, `RunOrderRow.tsx`): the gateway's answer read, and the words for
 * it. The order itself is never worked out here: `apps/mcp/src/botOrder/` reads it from the chain a run starts with.
 */

export type ProviderId = "claude" | "codex" | "google";
const IDS: readonly ProviderId[] = ["claude", "codex", "google"];

export interface Named {
  readonly id: ProviderId;
  readonly name: string;
}
/** A provider, and what it signs in with in the gateway's words ("2 shared logins, then this bot's own sign-in"). */
export interface Provider extends Named {
  readonly words: string;
  /** Its place in the order; null when it has nothing to sign in with, so it is never tried. */
  readonly position: number | null;
}

export interface RunOrder {
  readonly mine: boolean;
  /** Every provider in order, by name alone: all there is for somebody else's bot. */
  readonly names: readonly Named[];
  readonly revision: string;
  readonly main: Provider;
  readonly backups: readonly Provider[];
  /** Providers with a login that the card leaves out. */
  readonly available: readonly Provider[];
  /** On the card with no login: never tried, and gone from it on the next save. */
  readonly drops: readonly Named[];
  /** Whether the card has a `fallbacks:` line, so its environment's shared logins go first. */
  readonly sharing: boolean;
  readonly environment: string | null;
  readonly sharedLogins: number;
  /** Whether the Harness row can change the main provider for this bot. */
  readonly harnessChanges: boolean;
}

const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

function namedOf(value: unknown): Named | null {
  const raw = record(value);
  const id = IDS.find((each) => each === raw?.id);
  return id !== undefined && typeof raw?.name === "string" ? { id, name: raw.name } : null;
}
function providerOf(value: unknown): Provider | null {
  const named = namedOf(value);
  const raw = record(value);
  return named === null || typeof raw?.words !== "string" ? null : { ...named, words: raw.words, position: typeof raw.position === "number" ? raw.position : null };
}
const listOf = <T,>(value: unknown, read: (each: unknown) => T | null): T[] => (Array.isArray(value) ? value.map(read).filter((each): each is T => each !== null) : []);

const NOBODY: Provider = { id: "claude", name: "", words: "", position: null };

/** The gateway's `order` answer, or null for anything else. */
export function runOrderOf(body: unknown): RunOrder | null {
  const raw = record(body);
  if (raw === null || raw.on !== true) return null;
  if (raw.mine === false) {
    const names = listOf(raw.names, namedOf);
    return names.length === 0 ? null : { mine: false, names, revision: "", main: NOBODY, backups: [], available: [], drops: [], sharing: false, environment: null, sharedLogins: 0, harnessChanges: false };
  }
  const main = providerOf(raw.main);
  if (main === null || typeof raw.revision !== "string") return null;
  const backups = listOf(raw.backups, providerOf);
  return {
    mine: true,
    names: [main, ...backups].map(({ id, name }) => ({ id, name })),
    revision: raw.revision,
    main,
    backups,
    available: listOf(raw.available, providerOf),
    drops: listOf(raw.drops, namedOf),
    sharing: raw.sharing === true,
    environment: typeof raw.environment === "string" ? raw.environment : null,
    sharedLogins: typeof raw.sharedLogins === "number" ? raw.sharedLogins : 0,
    harnessChanges: raw.harnessChanges === true,
  };
}

export type OrderState = { readonly kind: "loading" } | { readonly kind: "failed" } | { readonly kind: "ready"; readonly order: RunOrder; /** Which save this order came back from, while the row is open: it says Saved. */ readonly saved?: number };

/** The row's value while it is shut: "Claude, Codex, Google", "Claude only". */
export function orderValue(state: OrderState): string {
  if (state.kind === "loading") return "";
  if (state.kind === "failed") return "Couldn’t load";
  // Nothing to sign in with, so nothing runs: the main one's name alone would look fine.
  if (state.order.mine && state.order.main.position === null && state.order.backups.length === 0) return "No logins";
  const names = state.order.names.map((each) => each.name);
  return names.length === 1 ? `${names[0]} only` : names.join(", ");
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
/** "Main · 2 shared logins", or a backup's "1 shared login". */
export const usesLine = (provider: Provider, main: boolean) => (main ? `Main · ${provider.words}` : capital(provider.words)).replace(/'/g, "’");

const nameList = (names: readonly Named[]) => names.map((each) => each.name).join(" and ");
const themOf = (names: readonly Named[]) => (names.length === 1 ? "it has" : "they have");

/** The card's backups with no login, and, once there is something to save, that the save takes them off: null when none. */
export const dropWords = (drops: readonly Named[], environment: string | null, saving: boolean): string | null => {
  if (drops.length === 0) return null;
  const none = `no login${environment === null ? "" : ` in ${environment}`}`;
  return saving ? `Saving removes ${nameList(drops)}: ${themOf(drops)} ${none}.` : `${nameList(drops)} ${drops.length === 1 ? "has" : "have"} ${none}, so ${drops.length === 1 ? "it is" : "they are"} never tried.`;
};

/** The backups a different environment would lose, said before it is saved: null when none. */
export const lostWords = (lost: readonly Named[], environment: string | null): string | null =>
  lost.length === 0 ? null : `${nameList(lost)} ${lost.length === 1 ? "has" : "have"} no login ${environment === null ? "without an environment" : `in ${environment}`}, so this bot will stop using ${lost.length === 1 ? "it as a backup" : "them as backups"}.`;
