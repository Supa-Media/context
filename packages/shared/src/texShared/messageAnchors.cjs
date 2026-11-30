/**
 * A message's anchor in a channel-day note (`### … {#msg-<hex>}`), and a key that ends in one. Moved from
 * `packages/communications/src/anchors.js` and `apps/mcp/src/search/commsIndex.js`, which re-export them, so the
 * six's `fetch` translation reads an anchored id the same way on both sides (`v2SearchFetch.cjs`).
 */
"use strict";

/** Anchors are `msg-` plus `ANCHOR_HEX_LENGTH` hex characters. */
const ANCHOR_PREFIX = "msg-";
const ANCHOR_HEX_LENGTH = 16;

/** Is this string one `messageAnchor` produced? */
function isMessageAnchor(value) {
  return (
    typeof value === "string" &&
    value.startsWith(ANCHOR_PREFIX) &&
    new RegExp(`^[0-9a-f]{${ANCHOR_HEX_LENGTH}}$`).test(value.slice(ANCHOR_PREFIX.length))
  );
}

/**
 * A key split at a trailing, well-formed message anchor: `{ path, anchor }`, or the key whole with `anchor` null.
 * A `#` anywhere else is an ordinary character in an ordinary key, and a note whose name really ends in one must keep
 * resolving to itself.
 *
 * @param {string} key
 * @returns {{path: string, anchor: string|null}}
 */
function splitMessageAnchor(key) {
  if (typeof key !== "string") return { path: key, anchor: null };
  const hash = key.lastIndexOf("#");
  if (hash === -1) return { path: key, anchor: null };
  const anchor = key.slice(hash + 1);
  if (!isMessageAnchor(anchor)) return { path: key, anchor: null };
  return { path: key.slice(0, hash), anchor };
}

module.exports = { ANCHOR_PREFIX, ANCHOR_HEX_LENGTH, isMessageAnchor, splitMessageAnchor };
