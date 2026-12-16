/** Build a validated position tree and its direct delegation rules. */
export function positionGraph(positions, links) {
  if (!Array.isArray(positions) || !Array.isArray(links)) throw new TypeError("positions and links must be arrays");
  const byId = new Map();
  const assigned = new Set();
  for (const p of positions) {
    if (
      !p ||
      typeof p.id !== "string" ||
      !p.id.trim() ||
      byId.has(p.id) ||
      !(p.parent === null || typeof p.parent === "string") ||
      !(p.actor === null || (typeof p.actor === "string" && p.actor.trim())) ||
      !["human", "bot"].includes(p.kind) ||
      !Array.isArray(p.areas) ||
      new Set(p.areas).size !== p.areas.length ||
      p.areas.some((a) => typeof a !== "string" || !a.trim() || assigned.has(a))
    )
      throw new TypeError("invalid or duplicate position");
    for (const a of p.areas) assigned.add(a);
    byId.set(p.id, p);
  }
  for (const p of positions) if (p.parent !== null && !byId.has(p.parent)) throw new TypeError("missing parent");
  const visiting = new Set(),
    visited = new Set();
  const visit = (id) => {
    if (visiting.has(id)) throw new TypeError("manager cycle");
    if (visited.has(id)) return;
    visiting.add(id);
    const parent = byId.get(id).parent;
    if (parent !== null) visit(parent);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of byId.keys()) visit(id);
  const edge = new Set();
  const delegations = links.map((d) => {
    if (
      !d ||
      !byId.has(d.from) ||
      !byId.has(d.to) ||
      d.from === d.to ||
      !Array.isArray(d.areas) ||
      !Array.isArray(d.actions) ||
      !Array.isArray(d.exclusions) ||
      (d.expiresAt !== null && !Number.isFinite(d.expiresAt)) ||
      [...d.areas, ...d.actions, ...d.exclusions].some((x) => typeof x !== "string" || !x.trim())
    )
      throw new TypeError("invalid delegation");
    const key = `${d.from}\0${d.to}`;
    if (edge.has(key)) throw new TypeError("duplicate delegation");
    edge.add(key);
    return d;
  });
  const marks = new Map();
  const walk = (id) => {
    if (marks.get(id) === 1) throw new TypeError("delegation cycle");
    if (marks.get(id) === 2) return;
    marks.set(id, 1);
    for (const d of delegations) if (d.from === id) walk(d.to);
    marks.set(id, 2);
  };
  for (const id of byId.keys()) walk(id);
  const ownerOf = (area) => positions.find((p) => p.areas.includes(area)) ?? null;
  const humanFor = (area, authorized = () => true) => {
    let p = ownerOf(area);
    while (p && (p.kind !== "human" || !p.actor || !authorized(p))) p = p.parent === null ? null : byId.get(p.parent);
    return p;
  };
  const actsFor = (from, to, area, action, now) =>
    from !== to &&
    byId.has(from) &&
    byId.has(to) &&
    Number.isFinite(now) &&
    Boolean(byId.get(from).actor && byId.get(to).actor) &&
    byId.get(from).actor !== byId.get(to).actor &&
    ownerOf(area)?.id === to &&
    delegations.some(
      (d) =>
        d.from === from &&
        d.to === to &&
        d.areas.includes(area) &&
        d.actions.includes(action) &&
        !d.exclusions.includes(action) &&
        (d.expiresAt === null || now < d.expiresAt),
    );
  return { ownerOf, humanFor, actsFor };
}
