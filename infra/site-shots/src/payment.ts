/**
 * A page with a card typed on it belongs to one payment.
 *
 * The caller names the payment it is on with `payment`, an id of its own: a turn's, or a background job's. Before any
 * part of a card is typed, that id is kept with the owner's browser (`./browserUseLedger.ts`), and from then on only
 * calls with the same id drive that browser. A call with another id, or none, ends it first and runs on a new one: the
 * person's sign-ins are in their saved profile, so only the page goes. Nothing has to run when a payment ends, so one
 * cut short is covered too.
 *
 * A browser no payment has typed a card on is anybody's, as it always was, and a call with no id still types a card on
 * one. The person's own view of the browser (`./view.ts`) is not a call here and never ends it.
 */

import type { Step } from "./browse";

const PAYMENT = /^[A-Za-z0-9_-]{8,128}$/;

/** The payment a call is on: its id, null when it names none, or undefined for one that is no id. */
export function paymentOf(body: unknown): string | null | undefined {
  const payment = (body as { payment?: unknown })?.payment;
  if (payment === undefined || payment === null) return null;
  return typeof payment === "string" && PAYMENT.test(payment) ? payment : undefined;
}

/** Whether these steps type any part of a card. */
export const typesCard = (steps: Step[]) => steps.some((step) => step.do === "fill" && step.field.startsWith("cc-"));

/** Steps that change nothing on a page: all that runs while it can't be told whose page it is. */
const LOOKING = new Set<Step["do"]>(["goto", "read", "look", "scroll", "wait"]);
export const onlyLooks = (steps: Step[]) => steps.every((step) => LOOKING.has(step.do));
