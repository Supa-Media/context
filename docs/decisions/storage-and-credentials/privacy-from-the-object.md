# Storage and credentials — an object-home workspace's access rules are judged from its object

### The gateway reads an object-home workspace's privacy rules from the object, not from Convex (2026-12-22)

*Status: accepted. Proposed by Workhorse under SUPA-93 (off-convex, P0 on the owner's word of 2026-12-18: "moving off
convex is a huge priority"). Decided by the owner on 2026-12-22, 9:54 AM ET, asked in chat whether Context can check
who is allowed to see a note from its own storage instead of asking Convex every time, with the privacy rules
unchanged and staff first: "YES PLEASE". If any step changes the privacy rules themselves, stop and ask the owner.*
It follows [object-row-writes](./object-row-writes.md) (the object is the writer of record for
access rules) and [convex-auth-only](./convex-auth-only.md).

**Today.** `/gateway/binding` (`apps/convex/functions/lib/gatewayRoutes/credentials.ts`) runs
`nodesPrivacy.authority` on every binding open, and the gateway judges privacy with the result
(`apps/mcp/src/sessionStore.js`, `store/privacyAuthority.js`), even when the workspace's `home` is `object`. That
query reads Convex's `nodes`/`nodeAccess` copy. It is one of the largest database I/O lines in the Dec 11 bill, and
it is the reader that goes stale once `files.tree-copy-stopped` stops the copy: a tier or grant change made in the
object would never reach the judge.

**Decision.**
1. For `home: object`, the workspace object renders the reader's rules (the same `{etag, folders, notes,
   accessVersion, readOnly?}` shape, per audience: member, guest, Tex chat names, Tex setup) from its own access
   rows. The gateway asks the object, with the request's own grant, and `/gateway/binding` stops sending `privacy`
   for those workspaces. Workspaces on `bucket` or `dual` are unchanged.
2. **The rules do not change.** The fold-only-narrows rule, the guest audience, the chat-folder rules and `readOnly`
   are the existing engine (`store/privacyAuthority.js`, `privacy/engine.js`) fed by a different source. No tier is
   widened by moving the source.
3. **Fail closed.** If the object cannot render the rules, the gateway treats everything as private, as it does today
   when Convex cannot (credentials.ts, "Eighth"). It never falls back to Convex's copy once the copy has stopped
   (`copyStale`, `lib/nodes/treeCopyStop.ts`, #1027); before the stop, the Convex answer may be used as the fallback.
4. **Parity before cutover.** The object's rendered rules are compared with `nodesPrivacy.authority` for every
   object-home workspace (the existing `workspaceObjectAccessParity` check) with zero diffs before the gateway
   switches, behind a flag that defaults off (staff first, then everyone after a clean week).
5. Grant resolution for outsiders (`lib/grants/outsider.ts`) follows as its own entry and PR.

**Rollback.** Turn the flag off; the binding route sends `privacy` from Convex again, and the copy is still written
until `files.tree-copy-stopped` is on.

**What a "simplification" would cost.** Leaving the read in Convex keeps one of the largest Convex I/O lines and makes
the mirror stop unsafe. Moving it without the parity check and fail-closed rule risks serving a stale or empty rule
set as open.

**Test that fails if reversed (to be added with the code).** A `home: object` binding open reads no
`nodesPrivacy.authority`; an object that cannot answer yields all-private; a stranger and a guest get the same
decisions as before on a parity fixture.

**Built (SUPA-93, 2026-12-23).** The object already served each reader's rules on every binding it opened itself
(`apps/mcp/src/store/objectBinding.js`, `ws.open`); Convex rendered them only on a miss (no usable kept binding) and on
the refresh behind a stale-served open, whose rules were discarded. Both now send `privacyFromObject: true` when the
object answered this reader's rules, and `/gateway/binding` answers `privacyFrom: "object"` with no `privacy` where the
workspace is on its object and `files.privacy-from-object` is on for every member (staff first, `everyone` for all).
A miss before the reader's rules (not a member, behind, no rules held) asks as before, and an answer naming the object
to a request that held none builds a store with no rules: closed. Once `files.tree-copy-stopped` has stopped the copy (`copyStale`), a gateway holding the object's rules is told to judge by them whatever this flag says, and one holding none gets no rules (#1344): closed. Parity before the staff switch: the production dry run
on 2026-12-23 compared 98 object-home workspaces, 98 equal, 0 differing, 0 failed. Tests:
`apps/mcp/test/privacyFromObject.test.mjs`, `apps/convex/__tests__/privacyFromObject.test.ts`.
