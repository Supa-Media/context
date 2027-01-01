import type { AppManifest, AppPermission } from "./app.js";

type Columns = Readonly<Record<string, Readonly<{ text?: boolean; list?: boolean; filter?: boolean }>>>;
/** The shape of `offered.json`. */
export type Offered = Readonly<{
  actions: Readonly<Record<string, Readonly<{ permission: string; was?: readonly string[] }>>>;
  folders: Readonly<Record<string, Readonly<{ columns: Columns }>>>;
  indexes: Readonly<Record<string, Readonly<{ columns: Columns }>>>;
  signals?: Readonly<Record<string, Readonly<{
    about: string;
    data: Readonly<Record<string, Readonly<{ note: boolean }>>>;
    was?: readonly string[];
  }>>>;
}>;
export type OfferedList = {
  actions: Record<string, { permission: AppPermission; was?: string[] }>;
  folders: Record<string, { columns: Record<string, { text?: true; list?: true; filter?: true }> }>;
  indexes: OfferedList["folders"];
  signals?: Record<string, { about: "note"; data: Record<string, { note: true }>; was?: string[] }>;
};
export function indexName(app: Pick<AppManifest, "id">, index: string): string;
export function appOf(id: string): string;
export function offeredBy(apps: readonly AppManifest[]): OfferedList;
export function currentName(offered: Offered, id: string, kind?: "actions" | "signals"): string | undefined;
export function brokenPromises(before: Offered, after: Offered): string[];
