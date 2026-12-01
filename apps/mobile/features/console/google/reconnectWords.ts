import { listWords, SERVICE_TITLES, type GoogleService } from "./googleStatus";

/** A product the last reconnect left out, and whether only acting in it was (`googleNarrowing.ts`). */
export type NarrowedProduct = { product: GoogleService; reads: boolean };

/**
 * What the person reads before a reconnect leaves for Google (Billy's t123
 * pick, 2026-12-01): which boxes to tick, and that leaving one out changes
 * nothing, since Context keeps the access it has.
 */
export function reconnectWarning(services: readonly GoogleService[]): string {
  const words = listWords(services.map((service) => SERVICE_TITLES[service]));
  const keep = words === "" ? "this account keeps working" : `${words} ${services.length === 1 ? "keeps" : "keep"} working`;
  return `On Google's page, tick every box so ${keep}. If you leave one out, Context keeps what it has and changes nothing.`;
}

/** Why the last reconnect changed nothing: what Google's answer left out. */
export function narrowedSentence(missing: readonly NarrowedProduct[]): string {
  const unread = missing.filter((one) => !one.reads).map((one) => SERVICE_TITLES[one.product]);
  const unchanged = missing.filter((one) => one.reads).map((one) => SERVICE_TITLES[one.product]);
  const parts = [
    ...(unread.length > 0 ? [`reading ${listWords(unread)}`] : []),
    ...(unchanged.length > 0 ? [`changes in ${listWords(unchanged)}`] : []),
  ];
  if (parts.length === 0) return "";
  return `Your last reconnect left out ${parts.join(" and ")}, so nothing changed.`;
}
