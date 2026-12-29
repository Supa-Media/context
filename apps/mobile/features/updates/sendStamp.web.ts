/**
 * The web sends no stamp: it is always the server's newest copy, and a header the gateway's CORS answer did not list
 * would stop the send. See `sendStamp.ts`.
 */
export function sendStamp(): string | null {
  return null;
}
