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
- **Always on.** It shipped behind the flag `console.growth-no-staff`, which is retired: Growth always asks. The
  census says that it left them out (`staffLeftOut`), so figures and lists can't disagree.
- **A customer in a workspace our team made** still counts as in a shared workspace; only the workspace is left out.
- **Old accounts.** Nothing is stored: every account, whatever its age, is judged by who is staff now. A deleted
  account is in no account figure, before or after. Its workspace's active days are kept without an owner to judge, so
  they stay in "Active workspaces" until they leave the 30 days.
- `__tests__/growthStaff.test.ts` fails if any of this is undone.

## Who a count of real people leaves out, and the Growth page that uses it (2026-12-24, SUPA-364)

Sayo approved the new Growth page on 2026-12-24, on condition of the design lead's yes, given the same day; the brief is
`projects/growth-page-redesign/brief.md` in @supa. About eight of our own accounts still got through the rule above.

- **Four rules, and only these** (`staffUserIds`): today's staff, test and synthetic accounts; a verified address that
  is a staff address plus a "+tag"; a reviewer or test address already named in code or settings
  (`listedTestEmails`); and an account staff archived on the People page.
- **The word "test" never hides anyone.** A real person may be called that. Such an account of ours is archived by hand.
- **For counting only.** A "+tag" address gets no staff access: `isAdminEmail` takes exact addresses, and
  `__tests__/staffAccounts.test.ts` fails if it ever takes one.
- **The page and the sheets change together.** The usage export names archived accounts in `staffPeople`, so the run
  marks their rows `staff` and every non-staff count leaves them out. The rows stay. Putting an
  account back brings it back on the page and in `activity.csv`, but not always in `sign-ups.csv`: a sign-up more than
  31 days old keeps its `staff` mark there, and `cohorts.csv` leaves it out too. On the Active people page they are
  marked with staff.
- **The page's counts** are `peopleActivity` with `totals` (`lib/adminFns/growthTotals.ts`): numbers only, nobody's
  name or id, and in the weekly table a count under 5 is not sent. It is an option on a read that was there, because
  Convex takes no new functions ([convex-auth-only](../storage-and-credentials/convex-auth-only.md)).
- **A number nobody can know says so**: "Too early", "Not kept" (texts are kept 30 days), "Can't read". Never 0.
- **No off switch.** The flag `console.growth-page` and the page before it were deleted (SUPA-483), so going back is a revert.
