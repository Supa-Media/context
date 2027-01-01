# Convex copies no tree row to a workspace's object (2027-01-01)

Decided by the owner, 2026-12-30: "take an Axe to convex except for auth ... we dont even need to fall back to
convex".

**Decision.** Names, folders and who may open them are written in the workspace object and nowhere else. Nothing
carries a change of them from Convex. Convex's `nodes`, `nodeAccess` and `nodeAccessState` rows stopped on 2026-12-26
and answer no person.

**What still goes from Convex to an object:**

- **A cleared storage binding.** A write to what a binding is made of (`lib/rowWatch/watch.ts` `BINDING_TABLES`, and
  the owner's zone) takes away the sealed copy the object keeps. The object may serve that copy for days
  (`SERVE_STALE_MS`), so a clear is owed until it lands: `workspaceObjectHomes.bindingClearDue` is written with the
  change and goes only when the object answered. `workspaceObjectBinding.clear` tries again for about 13 minutes, and
  the hourly sweep runs again what was lost.
- **Who may reach the workspace** (members, invites, groups, connections), by `accessObjectPush.ts`, sent at once and
  swept each minute.
- **Initial access (2027-01-01).** `workspaceObjectsMove.ts` opens the object with matching rules and an empty
  access set, with chat homes sealed. It imports no names or grants from the old tree.

**No writer is trusted to remember.** Every mutation in the deployment is built by `lib/rowWatch/mutations.ts`, which
watches the mutation's database, so a write to a binding or to who may reach what is noticed wherever it is made, and
one that rolls back takes its record with it. `__tests__/rowWatchGuard.test.ts` refuses a file that builds a mutation
around the wrapper.

**What a simplification would cost.** Dropping `bindingClearDue` and trusting one scheduled call leaves a workspace
served with an old bucket or key for up to a week after one lost call
(`__tests__/workspaceObjectBindingClear.test.ts`). Importing the frozen rows could restore access
that an owner has since revoked.
