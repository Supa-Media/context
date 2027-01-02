import type { Position } from "./projectAuthority";
export { requestAuthority, type Position, type Request } from "./projectAuthority";

/** The positions out of a `chart` answer, or null when the answer is not one. A workspace with no chart has none. */
export function positionsFrom(body: unknown): { positions: Position[]; version: number } | null {
  if (!body || typeof body !== "object") return null;
  const { chart, version } = body as { chart?: unknown; version?: unknown };
  if (!Number.isInteger(version)) return null;
  if (chart === null) return { positions: [], version: version as number };
  const raw = (chart as { positions?: unknown } | undefined)?.positions;
  if (!Array.isArray(raw)) return null;
  const positions: Position[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const { id, title, parent, actor, kind, areas, metrics } = item as Record<string, unknown>;
    if (typeof id !== "string" || id === "") continue;
    positions.push({
      id,
      ...(typeof title === "string" ? { title } : {}),
      parent: typeof parent === "string" ? parent : null,
      actor: typeof actor === "string" ? actor : null,
      kind: typeof kind === "string" ? kind : "human",
      areas: Array.isArray(areas) ? areas.filter((area): area is string => typeof area === "string") : [],
      ...(Array.isArray(metrics) ? { metrics: metrics.filter((m): m is string => typeof m === "string") } : {}),
    });
  }
  return { positions, version: version as number };
}
