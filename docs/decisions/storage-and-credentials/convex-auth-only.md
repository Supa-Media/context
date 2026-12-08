# Convex keeps sign-in and auth only, and CI refuses anything new (2026-12-08)

Dev, 2026-11-26: Convex holds sign-in and auth only; everything else moves to Durable Objects, R2, Analytics Engine
or D1 (the plan is `projects/off-convex` in @supa). Dev, 2026-12-08, after an audit found pull requests still adding
Convex state (a `testAccounts` table on Dec 7, an index on the billing table the same day): "fix this".

## The rule

New state never goes in Convex. A table, an index, an exported Convex function or an HTTP route outside sign-in
fails CI. Sign-in is what `auth` in `apps/convex/scope.json` names: the sign-in and proof-code tables, staff second
factor, OAuth for AI clients, and the files and routes that serve them. Convex Auth's own tables come from
`@supa-media/convex` and are not listed.

## How it is held

`scripts/check-convex-scope.mjs`, a step of Fast repository guards (so `pnpm precheck` runs it too), reads the code
offline and compares it with `apps/convex/scope.json`:

- something in the code the list lacks, outside sign-in, fails. A sign-in addition passes once `--write` lists it;
- something the list names that the code no longer has fails until `--write` drops it, so the list only shrinks;
- against the base commit, a list that gained an entry outside sign-in, or an `auth` block that grew, fails unless
  the pull request description has the line `Convex scope raised on the owner's call: <Dev's words, and where>`.
  An agent cannot write that line without Dev having said it.

Fields added to a table already listed are not counted: the table leaves whole.

## What breaking it costs

Every Convex addition is one more thing the move off Convex has to carry over, and one more read on the bill the
`convex-overage-to-zero` project is taking to zero. The check that fails if the guard is removed or weakened is its
own `--self-test`, which adds a fake table, index, function and route and must see each refused.
