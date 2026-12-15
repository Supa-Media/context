// The ledger authenticates a grant against the meaning of the visible notes.
// It does not own the chart. A new title or metric is not a new approver.
export async function authorityBinding(positions) {
  const entries = positions.map(({ id, kind, actor, parent, areas }) =>
    [id, kind, actor, parent, [...areas].sort()]);
  entries.sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(entries)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// Only depend on the positions the owner has entrusted and their management
// chains. An unrelated private position must not freeze all public work.
export function entrustedIds(positions, links, authorizedHumans, eligible) {
  const ids = new Set([...Object.values(authorizedHumans).flat(), ...eligible]);
  for (const { from, to } of links) { ids.add(from); ids.add(to); }
  const byId = new Map();
  for (const position of positions) {
    byId.set(position.id, position);
    if (position.areas.some((area) => Object.hasOwn(authorizedHumans, area))) ids.add(position.id);
  }
  for (const id of ids) {
    const parent = byId.get(id)?.parent;
    if (parent) ids.add(parent);
  }
  return [...ids].sort();
}

export async function grantsForFiles(stored, files) {
  const { positions, issues } = files;
  const grant = stored?.record;
  const bound = grant?.ids ? positions.filter(({ id }) => grant.ids.includes(id)) : positions;
  const valid = !!grant?.binding && !issues.length && grant.binding === await authorityBinding(bound);
  const record = valid
    ? { positions, links: grant.links, rules: grant.rules, authorizedHumans: grant.authorizedHumans }
    : { positions, links: [], rules: [], authorizedHumans: {} };
  return { chart: { version: stored?.version ?? 0, record }, authorityStale: !!stored && !valid };
}
