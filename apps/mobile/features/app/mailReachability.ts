import type { RouteReachability } from "./reachability";

/**
 * Agent Mail's own address, and what reaches it: the Mail button under the map on the right rail (the owner's boards,
 * 2026-11-25), and on a phone, which has no rail, a row of the @name menu beside the Vault. Spread into
 * `ROUTE_REACHABILITY`; the density lists are restated rather than imported, as in `appPaneReachability.ts`.
 */

const POINTER = ["medium", "wide"] as const;
const PHONE = ["compact"] as const;

export const MAIL_REACHABILITY: readonly RouteReachability[] = [
  {
    route: "/mail/[slug]",
    file: "app/(app)/(workspace)/mail/[slug]/index.tsx",
    reachable: true,
    from: [
      {
        surface:
          "the Mail page, from the Mail button under the map on the right rail",
        control: {
          file: "features/console/aside/AsideStrip.tsx",
          contains: ['testID="aside-strip-mail"', "onPress={mailRoute.toggle}"],
        },
        navigation: [
          {
            file: "../../packages/mail/screens/page/MailRouteContext.tsx",
            contains: [
              'router[how](mailHref(slug, to))',
            ],
          },
        ],
        region: "screen",
        densities: POINTER,
      },
      {
        surface: "the Mail page, from Mail in the @name menu on a phone",
        control: {
          file: "features/console/SwitcherMenu.tsx",
          contains: [
            'trigger === "phone"',
            "phone && mail !== undefined",
            'else if (id === "mail") mail?.openMail();',
          ],
        },
        navigation: [
          {
            file: "../../packages/mail/screens/page/MailRouteContext.tsx",
            contains: [
              'router[how](mailHref(slug, to))',
            ],
          },
        ],
        region: "account",
        densities: PHONE,
      },
    ],
  },
  {
    route: "/mail/[slug]/[...note]",
    file: "app/(app)/(workspace)/mail/[slug]/[...note].tsx",
    reachable: false,
    reason:
      "Agent Mail with a chat, a thread or a page open. The page writes this address itself as things are opened in it " +
      "(`packages/mail/screens/app/data/useMailAddress.ts`), so its way in is the page above.",
    marker: "Written by the page as things are opened",
  },
  {
    route: "/mail",
    file: "app/(app)/(workspace)/mail/index.tsx",
    reachable: false,
    reason: "An address cut short. It names no workspace, so it goes on to the console, which knows the last one open.",
    marker: "names no workspace",
  },
];
