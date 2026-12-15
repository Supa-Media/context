import { createContext, useContext, useMemo } from "react";
import { browseHref, type ConsoleRoute } from "../nav";
import type { ConsoleRouter } from "../layout/types";
import { organizationVisible } from "../settings/organization/visibility";
import { type ConsoleContext, type ConsoleData } from "../types";

interface OrganizationRoute {
  context: ConsoleContext;
  open: boolean;
  openFolder(): void;
  closeFolder(): void;
}

export function organizationFromQuery(value: string | string[] | undefined): boolean {
  return (Array.isArray(value) ? value[0] : value) === "1";
}

export function organizationRouteFor(
  router: Pick<ConsoleRouter, "push" | "setParams">,
  route: ConsoleRoute,
  data: Pick<ConsoleData, "contexts" | "selectedContextId" | "demo" | "visitor">,
  open: boolean,
): OrganizationRoute | undefined {
  const context = data.contexts.find((item) => item.id === data.selectedContextId) ?? null;
  if (route.kind !== "context" || context === null || context.slug !== route.slug ||
    data.visitor !== undefined || !organizationVisible(context, data.demo)) return undefined;
  return {
    context,
    open,
    openFolder: () => router.push(`${browseHref(context.slug)}?organization=1`),
    closeFolder: () => router.setParams({ organization: undefined }),
  };
}

const Route = createContext<OrganizationRoute | undefined>(undefined);
export const OrganizationRouteProvider = Route.Provider;

export function useOrganizationRoute(): OrganizationRoute | undefined {
  return useContext(Route);
}

export function useConsoleOrganizationRoute(router: ConsoleRouter, route: ConsoleRoute, data: ConsoleData, open: boolean) {
  return useMemo(() => organizationRouteFor(router, route, data, open), [router, route, data, open]);
}
