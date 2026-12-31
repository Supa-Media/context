/**
 * A workspace's tree rows as its workspace object holds them (`apps/mcp/src/workspaceStore/rows.js`;
 * `docs/decisions/storage-and-credentials/workspace-objects.md`).
 */

/** One row as the object takes it (`workspaceStore/api.js`). */
export interface ObjectRow {
  id: string;
  noteId: string | null;
  path: string;
  kind: "file" | "folder";
  storageKey: string | null;
  etag: string | null;
  size: number | null;
  collaborates: boolean;
  uploaded: number | null;
  role: string | null;
  order: number | null;
  archiveOf: string | null;
  /** A folder's Sort setting (`nodes.sort`). */
  sort: string | null;
  /** When the row was made (`_creationTime`). */
  created: number | null;
  at: number;
  /** The object's clock of the last change it made to this row, as Convex holds it (`nodes.objectAt`). */
  objectAt: number;
}

export interface ConvexRowLike {
  _id: string;
  /** The object's own id for a row it made (`nodes.objectId`): the row's id in the object, in place of `_id`. */
  objectId?: string;
  path: string;
  kind: "file" | "folder";
  noteId?: string;
  storageKey?: string;
  etag?: string;
  size?: number;
  goneAt?: number;
  objectAt?: number;
  collaborates?: boolean;
  uploaded?: number;
  role?: string;
  order?: number;
  archiveOf?: string;
  sort?: string;
  _creationTime?: number;
}

const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** The id the object knows a Convex row by: the object's own for a row it made, else the row's `_id`. */
export function objectIdOf(row: { _id: string; objectId?: string }): string {
  return typeof row.objectId === "string" && row.objectId !== "" ? row.objectId : String(row._id);
}

/** A live Convex row as the object row, stamped with `at` (the copy's clock); `null` for a gone row. */
export function objectRowOf(row: ConvexRowLike, at: number): ObjectRow | null {
  if (row.goneAt !== undefined) return null;
  return {
    id: objectIdOf(row),
    noteId: row.noteId ?? null,
    path: row.path,
    kind: row.kind,
    storageKey: row.storageKey ?? null,
    etag: row.etag ?? null,
    size: finite(row.size),
    collaborates: row.collaborates === true,
    uploaded: finite(row.uploaded),
    role: row.role ?? null,
    order: finite(row.order),
    archiveOf: row.archiveOf ?? null,
    sort: row.sort ?? null,
    created: finite(row._creationTime),
    at,
    objectAt: row.objectAt ?? 0,
  };
}

