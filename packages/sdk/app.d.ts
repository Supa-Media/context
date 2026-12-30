export type AppPermission = "notes.read" | "notes.write";

export type AppManifest = Readonly<{
  id: string;
  name: string;
  version: string;
  schemaVersion: number;
  permissions: readonly AppPermission[];
  indexes: readonly Readonly<{ id: string; version: number; fields: readonly string[] }>[];
  actions: readonly Readonly<{ id: string; mcp: Readonly<{ tool: string }>; permission: AppPermission }>[];
  views: readonly Readonly<{ id: string }>[];
}>;

/** Validate and snapshot an app's declarations. Only the host can grant access. */
export function defineApp(input: AppManifest): AppManifest;
