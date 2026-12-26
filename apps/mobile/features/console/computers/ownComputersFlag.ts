/**
 * Bots on people's own computers (SUPA-367): off, the rail has no Computers panel, a bot's card offers no computer and
 * the gateway starts none (`apps/mcp/src/botRunner/machineRunGate.js`).
 */
export const OWN_COMPUTERS_FLAG = "bots.own-computers";
/** Lets a person say a computer is only for their bots; off, the panel asks nothing about it and the gateway refuses it. */
export const DEDICATED_COMPUTERS_FLAG = "bots.dedicated-computers";
