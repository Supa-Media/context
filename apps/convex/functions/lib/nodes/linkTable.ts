/**
 * The map's link table (`workspaceGraph` in `lib/fileOps/graph.ts`): every
 * note and every link, read without opening a note, from the tree's rows and
 * the workspace object's facts (`objectFacts.ts`). It rides on the store
 * the barrier hands the map, non-enumerable, as the meaning index does, so
 * nothing that walks the store carries it out.
 */

import type { FileStore } from "../fileOps/store";

export interface LinkTable {
  /** Every note's bucket key and every link as `[source, kind, target]`. */
  read(): Promise<{ paths: string[]; links: string[][] }>;
  /** Notes changed since their links were read: the map is "catching up". */
  unparsed: number;
}

export function attachLinkTable(store: FileStore, table: LinkTable): FileStore {
  Object.defineProperty(store, "linkTable", { value: table, enumerable: false, configurable: true });
  return store;
}

export function linkTableOf(store: FileStore): LinkTable | null {
  const table = (store as unknown as { linkTable?: LinkTable }).linkTable;
  return table && typeof table === "object" && typeof table.read === "function" ? table : null;
}
