import { isDeepStrictEqual } from "node:util";
import { parseCsvRecords } from "../../packages/shared/src/sheetCsv.cjs";

const columns = [
  "area", "current_owner", "current_delegate", "proposed_position", "review", "recorded_metrics", "source",
];
export const migrationCounts = {
  records: 59, metrics: 55, named: 42, gaps: 16, deferred: 1, positions: 23, links: 4,
};

export function parseAreaMap(csv) {
  const { records, unterminated } = parseCsvRecords(csv.replace(/^\uFEFF/, ""));
  const [header, ...rows] = records;
  if (unterminated || !header || !isDeepStrictEqual(header.cells.map(cell => cell.replace(/:text$/, "")), columns)) {
    throw new Error("Invalid area-map CSV header or quoting");
  }
  return rows.map(({ line, cells }) => {
    if (cells.length !== columns.length) throw new Error(`Invalid CSV row width at line ${line}`);
    return Object.fromEntries(columns.map((column, index) => [column, cells[index]]));
  });
}

function actorLabel(value) {
  return value.split(" · ")[0].trim().toLowerCase();
}

function indexPositions(chart, rowsByArea) {
  const positions = new Map();
  const claims = new Map();
  for (const position of chart.positions) {
    if (typeof position.id !== "string" || !position.id || positions.has(position.id) ||
        typeof position.actor !== "string" || !position.actor || !Array.isArray(position.areas)) {
      throw new Error("Invalid or duplicate position");
    }
    positions.set(position.id, position);
    for (const area of position.areas) {
      if (claims.has(area)) throw new Error(`Area claimed by multiple positions: ${area}`);
      const row = rowsByArea.get(area);
      if (!row?.proposed_position) throw new Error(`Position claims an unmapped area: ${area}`);
      if ((position.title ?? position.id) !== row.proposed_position ||
          actorLabel(position.actor) !== actorLabel(row.current_owner)) {
        throw new Error(`Position or occupant differs from source: ${area}`);
      }
      claims.set(area, position.id);
    }
  }
  for (const position of positions.values()) {
    const seen = new Set();
    for (let cursor = position; cursor; cursor = positions.get(cursor.parent)) {
      if (seen.has(cursor.id)) throw new Error(`Reporting cycle at position: ${cursor.id}`);
      seen.add(cursor.id);
      if (cursor.parent != null && !positions.has(cursor.parent)) {
        throw new Error(`Unknown reporting parent for position: ${cursor.id}`);
      }
    }
  }
  return { positions, claims };
}

function indexLinks(links, assignments, positions, delegatePositions) {
  const delegates = new Map();
  for (const link of links) {
    if (link.from === link.to || !positions.has(link.from) || !positions.has(link.to) ||
        !Array.isArray(link.areas) || link.areas.length !== 1 ||
        !Array.isArray(link.actions) || !link.actions.length ||
        !Array.isArray(link.exclusions) || !link.exclusions.length ||
        [...link.actions, ...link.exclusions].some(scope => typeof scope !== "string" || !scope || scope.includes("*")) ||
        (link.expiresAt !== null && (!Number.isSafeInteger(link.expiresAt) || link.expiresAt <= 0))) {
      throw new Error("Invalid link scope, exclusions, expiration or endpoints");
    }
    const [area] = link.areas;
    const assignment = assignments.get(area);
    if (!assignment?.current_delegate || delegates.has(area) || assignment.position !== link.to ||
        actorLabel(positions.get(link.from).actor) !== actorLabel(assignment.current_delegate)) {
      throw new Error(`Invalid delegate scope or occupant: ${area}`);
    }
    const actingActor = actorLabel(positions.get(link.from).actor);
    const sameActorPositions = [...positions.values()].filter(position => actorLabel(position.actor) === actingActor);
    if (sameActorPositions.length > 1 && delegatePositions?.[area] !== link.from) {
      throw new Error(`Delegate scope needs an explicit source position for the shared actor: ${area}`);
    }
    delegates.set(area, { ...link, id: JSON.stringify([area, link.from, link.to]) });
  }
  for (const row of assignments.values()) {
    if (row.current_delegate && !delegates.has(row.area)) throw new Error(`Missing delegate proposal: ${row.area}`);
  }
  return delegates;
}

function locallySwitch(legacy, assignments, delegates) {
  const checkpoint = structuredClone(legacy);
  const active = new Map(checkpoint.map(row => [row.area, { ...row }]));
  const audit = [];
  for (const [area, assignment] of assignments) {
    if (assignment.route !== "position") continue;
    const row = active.get(area);
    const delegate = delegates.get(area);
    active.set(area, { ...row, current_owner: assignment.position, current_delegate: delegate?.id ?? "" });
    audit.push(area);
  }
  for (const row of checkpoint) {
    const after = active.get(row.area);
    if (after.source !== row.source || after.recorded_metrics !== row.recorded_metrics) {
      throw new Error(`Source or metrics changed: ${row.area}`);
    }
  }
  for (const row of checkpoint) active.set(row.area, row);
  if (!isDeepStrictEqual([...active.values()], legacy)) throw new Error("Rollback failed");
  return { verified: true, restoredRecords: active.size, restoredDelegates: delegates.size, auditEntries: audit.length };
}

export function rehearseOrganization(rows, chart, expected = migrationCounts) {
  if (!Array.isArray(chart.positions) || !Array.isArray(chart.links)) throw new Error("Invalid chart");
  const counts = {
    records: rows.length,
    metrics: rows.filter(row => row.recorded_metrics).length,
    named: rows.filter(row => row.current_owner).length,
    gaps: rows.filter(row => row.review === "Review owner").length,
    deferred: rows.filter(row => row.review === "Deferred").length,
    positions: chart.positions.length,
    links: chart.links.length,
  };
  if (!isDeepStrictEqual(counts, expected)) throw new Error(`Unexpected migration counts: ${JSON.stringify(counts)}`);
  const rowsByArea = new Map();
  for (const row of rows) {
    if (!row.area || !row.source || rowsByArea.has(row.area)) throw new Error(`Invalid or duplicate area: ${row.area}`);
    rowsByArea.set(row.area, row);
  }
  const { positions, claims } = indexPositions(chart, rowsByArea);
  const assignments = new Map();
  for (const row of rows) {
    const position = claims.get(row.area) ?? null;
    const route = row.review === "Deferred" ? "dormant" : row.review === "Review owner" ? "legacy" : "position";
    if (route === "position" ? !position : position || row.current_owner || row.current_delegate) {
      throw new Error(`Inconsistent review status or assignment: ${row.area}`);
    }
    assignments.set(row.area, { ...row, position, route });
  }
  const delegates = indexLinks(chart.links, assignments, positions, chart.delegatePositions);
  return {
    counts,
    assignments: [...assignments.values()],
    links: [...delegates.values()],
    rollback: locallySwitch(rows, assignments, delegates),
  };
}
