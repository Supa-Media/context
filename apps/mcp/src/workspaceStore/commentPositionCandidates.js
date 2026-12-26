/**
 * Prepare position choices only after the caller supplies the current chart and a
 * read-access check for the requesting actor. The picker is opt-in; an unknown
 * or failed access check never exposes a position. IDs remain separate from the
 * display label so positions with the same name are not conflated.
 */
export function positionCandidates({ enabled = false, positions = [], canRead } = {}) {
  if (enabled !== true || !Array.isArray(positions) || typeof canRead !== 'function') return [];
  const seen = new Set();
  const result = [];
  for (const position of positions) {
    if (!position || typeof position.id !== 'string' || !/^pos-[0-9]+$/.test(position.id) ||
        typeof position.name !== 'string' || !position.name.trim() || typeof position.path !== 'string' || !position.path || seen.has(position.id)) continue;
    let allowed = false;
    try { allowed = canRead(position.path) === true; } catch { /* Fail closed. */ }
    if (!allowed) continue;
    seen.add(position.id);
    const name = position.name.trim();
    result.push({ id: position.id, name, label: `@${name} (Position)` });
  }
  return result;
}
