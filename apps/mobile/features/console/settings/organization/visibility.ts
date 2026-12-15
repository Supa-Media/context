import type { ConsoleContext } from "../../types";

export function organizationVisible(
  context: Pick<ConsoleContext, "slug" | "kind" | "role"> | null,
  endpoint: string,
  optedIn: boolean,
  demo: boolean,
): boolean {
  if (demo || context?.kind !== "shared" || context.role === "visitor") return false;
  if (optedIn) return true;

  // This selects the settings entry. The gateway still checks workspace configuration and membership.
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:") return false;
    const host = url.hostname;
    if (host === "mcp.context.lc") return context.slug === "supa";
    return context.slug === "lumio" && (
      host === "mcp-staging.context.lc" || /^context-mcp-pr[1-9]\d*\.[a-z0-9-]+\.workers\.dev$/.test(host)
    );
  } catch {
    return false;
  }
}
