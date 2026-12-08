# Test users

## Test users are marked, never deleted, and kept out of the figures and the mail (2026-12-07)

*Decided by Dev, 2026-12-07, about six accounts the staging sign-up scripts left on production: "its fine, just mark
them as test users or something and get them out of my dashboards, and out of my emails". Not deleted.*

- **Not a deletion.** The account still signs in, texts and keeps its data.
- **Who is one.** An account whose sign-in number is a fictional North American 555-01XX one, which no real person
  holds (the Tex simulator's and the staging scripts' numbers). Nothing is stored for it: since 2026-12-08 the number on
  the account decides (`isTestUser`, `apps/convex/functions/lib/testAccounts.ts`), because Convex keeps sign-in only
  ([convex-auth-only](../storage-and-credentials/convex-auth-only.md)). The `testAccounts` mark table of 2026-12-07 is
  retired: the manual "Test accounts table clear" workflow empties it, and its definition is deleted after.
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
