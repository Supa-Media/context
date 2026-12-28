/** One act over many asks, as `MailStore` closes, answers and reopens them, and what an answer refused. */

import type { AskResult, AsksDone } from "./types";

/** The most asks one call closes. */
const AT_ONCE = 50;

/** Fifty to a call: `otherwise` is what is said of one the answer leaves out. */
export async function inTurn(asks: readonly string[], act: (some: string[]) => Promise<AsksDone>, otherwise: string): Promise<AskResult[]> {
  const results: AskResult[] = [];
  for (let from = 0; from < asks.length; from += AT_ONCE) {
    const some = asks.slice(from, from + AT_ONCE);
    const done = await act(some).catch((): AsksDone => ({ ok: false, problem: otherwise }));
    // What was done before a call that failed stays done, so the rest are told apart from it.
    const said = new Map(done.ok ? done.results.map((one) => [one.ask, one]) : []);
    results.push(...some.map((ask): AskResult => said.get(ask) ?? { ask, outcome: "refused", ref: null, told: false, problem: done.ok ? otherwise : done.problem }));
  }
  return results;
}

export const refusedOf = (results: readonly AskResult[]) => new Set(results.filter((one) => one.outcome === "refused").map((one) => one.ask));

/** Whether a read was refused because there is no such thing for this reader (`NotMail`), not because it was not answered. */
export const notTheirs = (error: unknown): boolean => [403, 404].includes((error as { status?: number } | null)?.status ?? 0);
