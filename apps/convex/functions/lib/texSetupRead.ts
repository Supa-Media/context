/**
 * Tex's own read of its setup in the pinned workspace (`ai/production/`, and the helper agents' `ai/agents/`).
 *
 * Every Tex turn runs on `ai/production/texting-assistant.md`, its skills and its jobs' setups (heartbeat,
 * housekeeping, dreams). Those notes are staff-only `team` rows in the pin. Until 2026-11-02 the gateway read them
 * through the person's own reach there, so a person who is not a member of the pin (a pin reader, read as a guest),
 * and every group chat once its setup row was read as the chat (2026-10-31), read nothing, and Tex silently
 * ran on its built-in words: no open web, five pages a turn, none of the setup's rules (owner, 2026-11-02: "peoples
 * tex should always have access to the production note").
 *
 * So a Tex client's token may ask for the pin's binding with `setupRead`, and gets it and its workspace object
 * answers a member's rules narrowed to these folders alone (`apps/mcp/src/workspaceStore/setupRules.js`): everything else in the pin is `private`, which a
 * read at `team` never sees. The person's own reach in the pin is unchanged, and nothing here is listed or
 * addressable by a tool; the gateway uses it only to read the setup (Tex's `gateway/agent/production.js`).
 */

/** The clients that are Tex: its texted turns, group chats, routines and its own jobs. Never an AI client or the console. */
export const TEX_SETUP_CLIENTS: ReadonlySet<string> = new Set([
  "context_texts",
  "context_texts_group",
  "context_routines",
  "context_heartbeat",
  "context_housekeeping",
  "context_dreams",
]);
