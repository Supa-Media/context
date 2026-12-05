/**
 * The first-party clients Tex's own jobs act as: a dream, the check-in (and
 * its pings) and housekeeping. Tex keeps when each runs (its own job schedule;
 * the repository split of 2026-11-30); Context mints each run's grant as one
 * of these (`texJobGrant.ts`), and the gateway decides by the client id.
 *
 * A grant lives as long as a run holds its place in Tex's schedule.
 */

/** The dream's client (Tex's `gateway/agent/dream.js`). */
export const DREAMS_CLIENT_ID = "context_dreams";
/** What the note's history and Connected apps call it. */
export const DREAMS_CLIENT_NAME = "Tex, dreaming";
export const DREAM_GRANT_TTL_MS = 15 * 60 * 1000;

/** The check-in's client (Tex's `gateway/agent/heartbeat.js`). */
export const HEARTBEAT_CLIENT_ID = "context_heartbeat";
export const HEARTBEAT_CLIENT_NAME = "Tex, checking in";
/** How long a check-in runs at most, and how long its grant lives. */
export const HEARTBEAT_LEASE_MS = 15 * 60 * 1000;
export const HEARTBEAT_GRANT_TTL_MS = HEARTBEAT_LEASE_MS;

/** Housekeeping's client (Tex's `gateway/agent/housekeeping.js`). */
export const HOUSEKEEPING_CLIENT_ID = "context_housekeeping";
export const HOUSEKEEPING_CLIENT_NAME = "Tex, keeping house";
export const HOUSEKEEPING_GRANT_TTL_MS = 15 * 60 * 1000;
