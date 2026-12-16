/**
 * Permanent position IDs (SUPA-228 Step 0, slice 0a; `projects/organization-and-authority/brief.md`). A position may
 * carry `pos: pos-N`, a number that never changes when the position is renamed; its slug (`cto`) stays an alias, so
 * `role:cto` and `role:pos-N` reach the same holder. Read only where `CONTEXT_ORG_CORE` is on.
 */
const NUMBER = /^pos-[1-9][0-9]{0,8}$/;

/** `pos-N` from a note's `pos:` value (`pos-17`, or `17`), or null when it is not one. */
export function positionNumber(value) {
  const text = typeof value === "number" ? `pos-${value}` : typeof value === "string" ? value.trim().toLowerCase() : "";
  const id = /^[0-9]+$/.test(text) ? `pos-${text}` : text;
  return NUMBER.test(id) ? id : null;
}

/**
 * Resolve an ID or alias to the permanent ID among `positions` (each `{ id, aliases? }`). `collisions` is true when
 * an alias names another position's ID or two positions share an alias; the caller then marks the chart unusable,
 * which fails closed.
 */
export function canonicalPositionIds(positions) {
  const map = new Map();
  let collisions = false;
  for (const { id } of positions) map.set(id, id);
  for (const { id, aliases = [] } of positions)
    for (const alias of aliases) {
      if (alias === id) continue;
      if (map.has(alias) && map.get(alias) !== id) collisions = true;
      map.set(alias, id);
    }
  return { collisions, of: (value) => (typeof value === "string" ? (map.get(value) ?? value) : value) };
}

/** The position in `positions` whose ID or alias is `value`, or null. */
export function positionByIdOrAlias(positions, value) {
  return positions?.find((p) => p.id === value) ?? positions?.find((p) => p.aliases?.includes(value)) ?? null;
}
