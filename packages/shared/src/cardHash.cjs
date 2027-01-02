/**
 * A short, stable digest of a title.
 *
 * FNV-1a, and it does not need to be cryptographic: it is a cache key, and the
 * only consequence of a collision is that a retitled share keeps its old card
 * until the next change. Deliberately the **same algorithm and width** as
 * `hashTitle` in `infra/router/src/preview.ts`, because the router puts this
 * value in the card's URL and the two must agree — asserted in
 * `__tests__/cardKey.test.ts` rather than left to a comment.
 */
function hashTitle(title) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < title.length; i += 1) {
    hash ^= title.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

module.exports = { hashTitle };
