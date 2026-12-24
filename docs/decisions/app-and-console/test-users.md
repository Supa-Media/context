# Test users

## Test users are marked, never deleted, and kept out of the figures and the mail (2026-12-07)

*Decided by Dev, 2026-12-07, about six accounts the staging sign-up scripts left on production: "its fine, just mark
them as test users or something and get them out of my dashboards, and out of my emails". Not deleted.*

- **Not a deletion.** The account still signs in, texts and keeps its data.
- **Who is one.** An account whose sign-in number is a fictional North American 555-01XX one, which no real person
  holds (the Tex simulator's and the staging scripts' numbers). Nothing is stored for it: since 2026-12-08 the number on
  the account decides (`isTestUser`, `apps/convex/functions/lib/testAccounts.ts`), because Convex keeps sign-in only
  ([convex-auth-only](../storage-and-credentials/convex-auth-only.md)). The `testAccounts` mark table of 2026-12-07 was
  emptied on staging and production and deleted on 2026-12-08.
- **Where it shows.** The console's People list leaves test users out of "Everyone" and shows them under its "Test
  users" status, as it does archived accounts. Growth and Usage leave them and the workspaces they made out of every
  figure. The usage sheets (Active humans, sign-ups and the rest) drop every row of theirs, the ones already written
  included, by their person id. No staff sign-up alert mail goes out for a test user or a fictional number, and no ad
  network hears of one.
- **Staging Tex sets nobody up.** `/agent-texts/setup` is closed to Tex's staging Worker: staging Tex runs on
  production Context, so a simulator text from a fictional number was being set up as a real production account. A
  sign-up check runs on a pull request's preview instead.
- **What a "simplification" would cost.** Reading `archivedUserIds` alone in the census, or dropping the sheet filter
  in `runUsage.js`, puts fake people back in Growth and Active humans; `__tests__/testAccounts.test.ts` and
  `test/dataSyncUsage.test.mjs` ("a test user's rows leave every sheet") fail.

## The Growth page leaves staff out too (2026-12-24, SUPA-347)

Approved for engineering by the CTO and the DevOps lead, 2026-12-24, so the page agrees with Active humans (non-staff).

- **What.** Growth asks `censusReport` and `usageReport` for `leaveOutStaff`, and drops the same people from its lists.
  Staff and synthetic accounts are `staffUserIds` (`apps/convex/functions/lib/staffAccounts.ts`), the rule the usage
  sheets use; the workspaces they made go with them. Home and Usage don't ask, and still count staff.
- **The off switch** is the flag `console.growth-no-staff`, read on the server (`lib/adminFns/growthStaff.ts`). The
  census says which way it answered (`staffLeftOut`), so figures and lists can't disagree.
- **A customer in a workspace our team made** still counts as in a shared workspace; only the workspace is left out.
- **Old accounts.** Nothing is stored: every account, whatever its age, is judged by who is staff now. A deleted
  account is in no account figure, before or after. Its workspace's active days are kept without an owner to judge, so
  they stay in "Active workspaces" until they leave the 30 days.
- `__tests__/growthStaff.test.ts` fails if any of this is undone.
