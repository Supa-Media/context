/**
 * WHETHER A CONNECTION SEES EVERY NOTE OF ITS PERSONAL WORKSPACE: the
 * person's own connection to their personal workspace, as its owner, with
 * the private tier.
 *
 * Tex reads its desk's notes by key only on such a connection
 * (Tex's code, which re-exports this), and
 * Context reads the person's history file straight from their ledger on it
 * (`apps/mcp/src/tools/notes/historyRead.js`): that connection sees every
 * note there, so neither shows anything `read_note` would not. One rule, so
 * both sides make it the same way. Reads only the store's `contexts`.
 */

/** Whether this connection may read the desk's notes by key: its own personal workspace, as owner, private tier. */
function deskEligible(store) {
  const current = (Array.isArray(store?.contexts) ? store.contexts : []).find((entry) => entry?.current === true);
  return current?.kind === "personal" && current.role === "owner" && current.tier === "private";
}

module.exports = { deskEligible };
