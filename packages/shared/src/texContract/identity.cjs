/**
 * Who is acting and which contexts a session reaches: the audit actor, a
 * personal context's display name, the reachable-context list, and a
 * context's addressable name. Read off the session alone, so the gateway
 * (`apps/mcp/src/context/identity.js`, which re-exports these) and Tex hold one copy.
 */

const { reachForRole } = require("./scopeClamp.cjs");

/**
 * The pinned workspace, addressed as a tool call would address it. The same value as `PINNED_CONTEXT_NAME` in
 * `apps/mcp/src/orient/globalNote.js`; `apps/mcp/test/texContractIdentity.test.mjs` holds the two together.
 */
const PINNED_CONTEXT_NAME = "@context-lc";

/* --------------------------------- MCP ---------------------------------- */

/**
 * Who a write in this context is recorded as.
 *
 * One function rather than two literals, because a cross-context call builds a
 * second store and the audit line on it must name the context it was written
 * in. Two copies of this object is how a note filed into somebody's workspace ends
 * up stamped with the workspace the client happened to connect to.
 */

function actorFor(session) {
  return {
    workspaceId: session.workspaceId,
    workspaceKind: session.workspaceKind,
    // The workspace's @name, for an answer that tells an agent the context: to pass back (`botBind.js` `toolSetupBot`).
    workspaceSlug: typeof session.workspaceSlug === "string" ? session.workspaceSlug : null,
    userId: session.actorUserId,
    clientId: session.actorClientId,
    // The name the client registered: display text for the opens log (`search/opens.js`), never read for a decision.
    clientName: typeof session.actorClientName === "string" ? session.actorClientName : null,
    grantId: session.grantId,
    // A grant made for a Tex group chat, under any client: a run on a computer started from a group is the group's
    // still, and the vault gives it only the group's keys (`vault/access.js` `workspaceOnly`).
    ...(typeof session.texChatId === "string" && session.texChatId !== "" ? { groupChat: true, chat: session.texChatId, ...(typeof session.texTaggerId === "string" && session.texTaggerId !== "" ? { taggerId: session.texTaggerId } : {}) } : {}),
    // The two the form tools need, carried the same way and for the same
    // reason: a form response records *who*, and a form's `submit` policy is
    // compared against the caller's role in the context the call was routed
    // to. Both are already on the session `actorFor` is built from, and both
    // are ids and slugs — never a credential.
    role: session.role,
    // The acting person's feature flags, for a gate the gateway decides on the actor alone, below the session: an
    // agent's change to a project field is held as a proposal only with `projects.agent-proposals` on
    // (`apps/mcp/src/proposals/gate.js`). Flag ids only.
    flags: Array.isArray(session.flags) ? session.flags.filter((flag) => typeof flag === "string") : [],
    // A bot's helper: its name, its bot and its note (`sessionPayload.js`), so its mail, its caret and its activity say
    // "Claude via Grok Bot" (`tools/notes/botHelpers.js`). Display and signing only; it decides no access.
    ...(session.helper !== undefined && session.helper !== null ? { helper: session.helper } : {}),
    /**
     * The `@names` this grant reaches in this workspace (its groups, and the
     * person's own handles), for a vault key given to a group
     * (`vault/access.js`). Names only, the set `canSee` already reads.
     */
    groups: [...(session.grantedGroups ?? [])],
    name: personalNameFor(session),
    /**
     * The person's former usernames, still theirs (`docs/decisions/identity-and-access/username-changes.md`), so a
     * card or a folder written under the old name (`belongs_to: "@old"`, `bots/old/`) is still theirs
     * (`botFolders.cjs`; bots grouped by owner, 2026-11-28).
     */
    formerNames: personalAliasesFor(session),
    /**
     * The client's own name, for the one reader who is a person.
     *
     * `clientId` is an opaque registration id and says nothing to anybody; the
     * activity file is a document somebody opens, and "@sayo's Claude added
     * three notes" is the sentence the feature exists to produce. It is the
     * name the client asserted at registration, so it is display text and
     * never an identity — every authorization decision still reads
     * `clientId`, which is the one the control plane issued.
     */
    client: typeof session.actorClientName === "string" ? session.actorClientName : null,
    /** When this connection last fetched our tool list; see `tools/news.js`. */
    toolsListedAt: Number.isFinite(session.toolsListedAt) ? session.toolsListedAt : null,
  };
}

/**
 * The caller's username — their own workspace's slug, with the `@`.
 *
 * A response says who wrote it, and the only name that means anything across
 * contexts is the one in the global username namespace. It is read off the
 * connection's covered contexts rather than passed in, so a submission cannot
 * claim to be from somebody else: `submitted_by` is stamped here, never taken
 * from an argument.
 *
 * **All three clauses are load-bearing, and `role === "owner"` is the one that
 * is easy to leave out.** `session.workspaces` is every context this connection
 * may address, so a personal context in it is *not* evidence that it is this
 * person's: a personal workspace "may gain more members when that person shares
 * it" (`schema.ts`), and `contextsForGrant` puts the context the grant was
 * approved against at the head of the set. A guest who connected to
 * `/@alice/mcp` therefore has Alice's personal context first in their own
 * covered set, and a copy of this predicate missing the role clause named that
 * guest `@alice` — in Alice's note, to Alice. The role settles it because the
 * control plane writes `role: "owner"` in exactly one place, when a workspace
 * is created, for its creator, and an invitation can confer `editor` or
 * `member` and nothing else: one member of a personal context is its owner, and
 * that owner is the person its slug names.
 *
 * `kind === "personal"` is load-bearing for the same reason in the other
 * direction. Usernames and workspace slugs are one global namespace, so a
 * shared context's slug on a caret or a signature reads as a person who does
 * not exist.
 *
 * `null` for a connection whose person has no personal context — which is not
 * a state the product produces, but is one a self-hosted deployment or a stale
 * grant can, and the callers refuse or fall back rather than invent a name.
 * Never `@null`: an absent slug is a missing handle, not a handle spelled
 * "null", in a namespace where that is a word somebody could hold.
 */
/** The caller's former usernames, each with the `@`; empty when they never changed it. */
function personalAliasesFor(session) {
  const own = (session?.workspaces || []).find((entry) => entry.kind === "personal" && entry.role === "owner" && entry.slug);
  return Array.isArray(own?.aliases) ? own.aliases.filter((name) => typeof name === "string" && name !== "").map((name) => `@${name}`) : [];
}

function personalNameFor(session) {
  const own = (session?.workspaces || []).find(
    (entry) => entry.kind === "personal" && entry.role === "owner" && entry.slug
  );
  return own ? `@${own.slug}` : null;
}

/**
 * Whether this connection's person edits the pinned workspace `@context-lc`
 * (its AI setup and its shared notes): an owner or an editor there, as the
 * gateway's session says. A member or a reader, a session that does not reach
 * it, and a self-hosted deployment with no pinned workspace are all `false`.
 * The control plane decides again wherever it matters (`tryIt.js`, `runModel.js`).
 */
function editsPinnedContext(session) {
  const pinned = contextsFor(session).find((entry) => entry.name === PINNED_CONTEXT_NAME);
  return pinned !== undefined && (pinned.role === "owner" || pinned.role === "editor");
}

/**
 * The contexts this connection can address, as `orient` needs to name them.
 *
 * Request-scoped metadata on the store, like `store.actor`, because the tool
 * layer takes a store and a scope and nothing else — and a reach an agent is
 * never told about is a reach nobody uses.
 *
 * A covered context with no slug is dropped rather than listed: the name is how
 * a tool call addresses one, so an entry nothing can be passed as would be an
 * offer that refuses.
 */
function contextsFor(session) {
  return (session.workspaces || [])
    .filter((entry) => typeof entry.slug === "string" && entry.slug !== "")
    .map((entry) => {
      /*
        The role is what this connection's person holds there; the reach is what
        *this connection* may do with it, which is the role intersected with the
        grant's own scopes. Both travel, because orientation describes contexts
        it does not open — the ones past the fan-out cap, and every one of them
        when `orient` was itself addressed elsewhere — and a description drawn
        from the role alone is wrong in both directions.
      */
      const reach = reachForRole(session, entry.role);
      return {
        name: `@${entry.slug}`,
        role: entry.role,
        kind: entry.kind,
        current: entry.workspaceId === session.workspaceId,
        canWrite: reach.canWrite,
        grantWrites: reach.grantWrites,
        // A group asker's own personal workspace reads at the grant's tier and opens none of its notes to the chat (P-8).
        tier: reach.tier,
        ...(entry.askerOwn === true ? { askerOwn: true } : {}),
      };
    });
}

function contextNameFor(session) {
  return `@${session?.workspaceSlug || session?.workspaceId || "context"}`;
}

module.exports = { actorFor, personalNameFor, editsPinnedContext, contextsFor, contextNameFor, PINNED_CONTEXT_NAME };
