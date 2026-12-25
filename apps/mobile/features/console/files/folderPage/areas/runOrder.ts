/**
 * The gateway's answer about a bot's run order, read (SUPA-359, `RunOrderRow.tsx`). `useBotRunIO.ts` is in the app's
 * first load, so only the reading is here; what the row says is `runOrderWords.ts`. The order itself is never worked
 * out here: `apps/mcp/src/botOrder/` reads it from the chain a run starts with.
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
