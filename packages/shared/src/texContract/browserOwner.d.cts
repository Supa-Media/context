export function browserOwner(env: { GATEWAY_SECRET?: unknown } | null | undefined, userId: unknown): Promise<string | null>;
export function groupBrowserOwner(env: { GATEWAY_SECRET?: unknown } | null | undefined, group: { key?: unknown; members?: unknown } | null | undefined): Promise<string | null>;
