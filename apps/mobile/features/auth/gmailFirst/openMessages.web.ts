/**
 * In this tab, not `Linking.openURL`: on the web that is `window.open`, which
 * a browser blocks without a tap and which leaves an empty tab behind.
 */
export function openMessages(href: string): void {
  if (typeof window === "undefined") return;
  window.location.assign(href);
}
