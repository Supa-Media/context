/**
 * The decision grants an owner published (links, rules, authorizedHumans), applied to the positions as the reader's
 * position notes give them now. Seats are never stored with the grants (Dev, 2026-12-20: the notes are the org
 * chart), so a holder change in a note holds at once with no republish. A grant naming a position this reader cannot
 * see is left out, so the grants never reveal a seat the notes hold back; position notes with issues hold every grant
 * back until they are fixed.
 */
export async function grantsForFiles(stored, files) {
  const { positions, issues } = files;
  const grant = stored?.record;
  const valid = !!grant && !issues.length;
  const visible = new Set(positions.map((p) => p.id));
  const authorizedHumans = {};
  for (const [area, ids] of Object.entries(valid ? grant.authorizedHumans ?? {} : {})) {
    const seen = Array.isArray(ids) ? ids.filter((id) => visible.has(id)) : [];
    if (seen.length) authorizedHumans[area] = seen;
  }
  const links = (valid ? grant.links ?? [] : []).filter((l) => visible.has(l.from) && visible.has(l.to));
  const record = { positions, links, rules: valid ? grant.rules ?? [] : [], authorizedHumans };
  return { chart: { version: stored?.version ?? 0, record }, authorityStale: !!stored && !valid };
}
