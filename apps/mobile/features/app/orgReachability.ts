import type { RouteReachability } from "./reachability";

/**
 * The Organization app's own address, and what reaches it: its button under Agent Mail on the right rail (Seyi,
 * 2026-12-25), and on a phone, which has no rail, a row of the @name menu beside Agent Mail. Spread into
 * `ROUTE_REACHABILITY`; the density lists are restated rather than imported, as in `appPaneReachability.ts`.
 */

const POINTER = ["medium", "wide"] as const;
const PHONE = ["compact"] as const;
const OPENS = [{ file: "../../packages/organization/screens/page/OrgRouteContext.tsx", contains: ["router[how](orgHref(slug, to))"] }];

export const ORG_REACHABILITY: readonly RouteReachability[] = [
  {
    route: "/org/[slug]",
    file: "app/(app)/(workspace)/org/[slug]/index.tsx",
    reachable: true,
    from: [
      {
        surface: "the Organization app, from its button under Agent Mail on the right rail",
        control: { file: "features/console/aside/AsideStrip.tsx", contains: ['testID="aside-strip-org"', "onPress={orgRoute.toggle}"] },
        navigation: OPENS,
        region: "screen",
        densities: POINTER,
      },
      {
        surface: "the Organization app, from Organization in the @name menu on a phone",
        control: {
          file: "features/console/SwitcherMenu.tsx",
          contains: ['trigger === "phone"', "phone && org !== undefined", 'else if (id === "org") org?.openOrg();'],
        },
        navigation: OPENS,
        region: "account",
        densities: PHONE,
      },
    ],
  },
  {
    route: "/org",
    file: "app/(app)/(workspace)/org/index.tsx",
    reachable: false,
    reason: "An address cut short. It names no workspace, so it goes on to the console, which knows the last one open.",
    marker: "names no workspace",
  },
];
