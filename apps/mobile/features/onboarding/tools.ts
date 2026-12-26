/** Which grants are Context's own, and which are an AI app the person connected. */

/** The console's own grant. It is the person's own hand, not a tool of theirs. */
export const CONSOLE_CLIENT_ID = "context_console";

/**
 * Context's own grants: the console signed in to itself, and Tex (its texted turns, group chats, routines and its own
 * jobs, the control plane's `TEX_SETUP_CLIENTS`). None is an AI app the person connected, so none completes "Connect
 * your AI" or is listed under AI apps (Urkel's onboarding audit, 2026-12-01: one message to Tex in the web panel drew
 * "a tool is connected", and Connected apps listed Tex and "Context (this app)").
 */
export const OWN_CLIENT_IDS: ReadonlySet<string> = new Set([
  CONSOLE_CLIENT_ID,
  "context_texts",
  "context_texts_group",
  "context_routines",
  "context_heartbeat",
  "context_housekeeping",
  "context_dreams",
]);

/** Whether a grant is one of Context's own, not an AI app the person connected. */
export function isOwnClient(clientId: string): boolean {
  return OWN_CLIENT_IDS.has(clientId);
}

/** The fields of `grants.listGrants` these rules read. */
export interface GrantFacts {
  clientId: string;
  clientName?: string | null;
  status: string;
  /** True for the viewer's client; false for another member's owner-visible row. */
  isMine?: boolean;
  lastUsedAt?: number | null;
}
