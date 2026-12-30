export type AppPermission = "notes.read" | "notes.write";

export type AppManifest<View extends string = string> = Readonly<{
  id: string;
  name: string;
  version: string;
  schemaVersion: number;
  permissions: readonly AppPermission[];
  indexes: readonly Readonly<{ id: string; version: number; scope?: "workspace"; fields: readonly string[] }>[];
  actions: readonly Readonly<{ id: string; mcp: Readonly<{ tool: string }>; permission: AppPermission }>[];
  views: readonly Readonly<{ id: View; index?: string }>[];
}>;

/** Validate and snapshot an app's declarations. Only the host can grant access. */
export function defineApp<View extends string>(input: AppManifest<View>): AppManifest<View>;

/** Return the cost label and field selection for a declared, indexed view. */
export function noteViewQuery<View extends string>(app: AppManifest<View>, id: NoInfer<View>): Readonly<{
  app: string;
  select: readonly string[];
}>;
