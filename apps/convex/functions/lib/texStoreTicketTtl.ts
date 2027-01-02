/**
 * How long one ticket opens its workspace's objects (`objectTicket.ts`, `texStoreTickets.ts`). A plain module of its own
 * so the tickets, which queries and mutations reach through the note-fact
 * readers, does not load a module of registered functions mid-import.
 */
export const TEX_STORE_TICKET_TTL_MS = 5 * 60 * 1000;
