/** What a bot's Run order row says (SUPA-359, `RunOrderRow.tsx`): apart from `runOrder.ts`, so it loads with the row. */

import type { Named, Provider, RunOrder } from "./runOrder";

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
