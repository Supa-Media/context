/**
 * `/gateway/workspaces/*` for the stub, cleared as the real route clears them
 * (`apps/convex/functions/lib/gatewayRoutes/workspaces.ts`): a live grant, the
 * workspace named inside its reach, and its `context:write`. A stub laxer than
 * that would let every isolation test below pass on the stub's manners.
 */

const NAME = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
const RESERVED = new Set(["brain", "brains", "workspace", "context", "admin"]);
const LAYOUTS = {
  para: ["0-inbox", "1-projects", "2-areas", "3-resources", "9-archive"],
  business: ["0-inbox", "1-projects", "2-areas", "3-resources", "4-clients", "5-teams", "9-archive"],
  product: ["0-inbox", "1-projects", "2-areas", "3-resources", "5-teams", "6-products", "9-archive"],
};
const FOLDERS = { clients: "4-clients", teams: "5-teams", products: "6-products" };

export function createWorkspaceRoutes({ grantForAccessToken, coveredContexts, workspaces, grants }) {
  const calls = [];
  /** userId → [{ slug, name, role }]: the invitations each person can still answer (`/gateway/workspaces/invitations`). */
  const invitations = new Map();
  /** userId → { username, formerNames, changes }: a username changed by text (`/gateway/account/name`). */
  const usernames = new Map();

  async function clear(body) {
    const grant = await grantForAccessToken(body.accessToken);
    if (!grant || !grant.scopes.includes("context:write")) return null;
    const entry = coveredContexts(grant).find((row) => row.workspaceId === body.expectedWorkspaceId);
    return entry ? { grant, entry } : null;
  }

  function nameProblem(slug) {
    if (!NAME.test(slug)) return "Use 3 to 32 lowercase letters, digits and hyphens.";
    if (RESERVED.has(slug)) return "That name is reserved.";
    if ([...workspaces.values()].some((row) => row.slug === slug)) return "That name is taken.";
    return null;
  }

  async function handle(path, body) {
    switch (path) {
      case "/gateway/workspaces/create": {
        const cleared = await clear(body);
        if (!cleared) return { workspace: null };
        const slug = String(body.slug ?? "").toLowerCase();
        const problem = nameProblem(slug);
        calls.push({ path, userId: cleared.grant.userId, slug, dryRun: body.dryRun === true, invitations: body.invitations });
        if (body.dryRun === true) {
          return { workspace: { ok: true, dryRun: true, available: problem === null, normalized: slug, ...(problem ? { message: problem } : {}) } };
        }
        if (problem) return { workspace: { ok: false, message: problem } };
        const workspaceId = `ws_created_${calls.length}`;
        workspaces.set(workspaceId, { slug, kind: "shared" });
        // The real person is now its owner, so every grant of theirs reaches it.
        for (const grant of grants.values()) {
          if (grant.userId === cleared.grant.userId) grant.alsoMemberOf = [...(grant.alsoMemberOf || []), { workspaceId, role: "owner" }];
        }
        const invited = Array.isArray(body.invitations) ? body.invitations.length : 0;
        return { workspace: { ok: true, slug, storage: "starting", ...(invited > 0 ? { invited } : {}) } };
      }
      case "/gateway/workspaces/layout": {
        const cleared = await clear(body);
        if (!cleared) return { layout: null };
        calls.push({ path, userId: cleared.grant.userId, workspaceId: cleared.entry.workspaceId, template: body.template, role: body.role, job: body.job, jobPath: body.path });
        if (body.job !== undefined) {
          // As `giveJobHandler`: owner only; the real refusals are the control plane's own tests.
          if (cleared.entry.role !== "owner") return { layout: { ok: false, message: "Only an owner of this workspace can choose which folder does a job." } };
          if (body.job === "archive" && typeof body.path === "string" && body.path.includes("/")) return { layout: { ok: false, message: "Archive stays at the top of the workspace." } };
          return { layout: { ok: true, job: body.job, folders: body.path === null ? [] : [body.path] } };
        }
        if (body.role !== undefined) {
          if (cleared.entry.role !== "owner" && cleared.entry.role !== "editor") return { layout: { ok: false, message: "Adding a folder needs an owner or an editor of this workspace." } };
          return FOLDERS[body.role] ? { layout: { ok: true, folders: [FOLDERS[body.role]] } } : { layout: null };
        }
        if (cleared.entry.role !== "owner") return { layout: { ok: false, message: "Only an owner of this workspace can choose its layout." } };
        return LAYOUTS[body.template] ? { layout: { ok: true, queued: true, folders: LAYOUTS[body.template] } } : { layout: null };
      }
      case "/gateway/workspaces/invite": {
        // As `gatewayWorkspacesInviteHandler`: a shared workspace, by its owner.
        const cleared = await clear(body);
        if (!cleared || !Array.isArray(body.invitations) || body.invitations.length === 0) return { invite: null };
        calls.push({ path, userId: cleared.grant.userId, workspaceId: cleared.entry.workspaceId, invitations: body.invitations });
        if (cleared.entry.kind !== "shared") return { invite: { ok: false, message: "People are invited into a shared workspace; a personal one stays yours." } };
        if (cleared.entry.role !== "owner") return { invite: { ok: false, message: "Only an owner of this workspace can invite people into it." } };
        return { invite: { ok: true, invited: body.invitations.length } };
      }
      case "/gateway/workspaces/members": {
        // As `gatewayWorkspacesMembersHandler`: a shared workspace, by its owner; owners stay in the app.
        const cleared = await clear(body);
        if (!cleared || !["list", "set_role", "remove", "cancel_invite", "groups", "make_group", "group_add", "group_remove", "delete_group"].includes(body.op)) return { members: null };
        calls.push({ path, userId: cleared.grant.userId, workspaceId: cleared.entry.workspaceId, op: body.op, who: body.who, role: body.role, ...(body.group === undefined ? {} : { group: body.group }) });
        if (cleared.entry.kind !== "shared") return { members: { ok: false, message: "A personal workspace has only its owner in it; members are in shared workspaces." } };
        if (cleared.entry.role !== "owner") return { members: { ok: false, message: "Only an owner of this workspace can change who is in it." } };
        if (body.op === "list") {
          return {
            members: {
              ok: true,
              people: [
                { handle: "homer", email: "homer@example.test", name: "Homer", role: "owner", owner: true, you: true },
                { handle: "bart", email: "bart@example.test", role: "editor", owner: false, you: false },
              ],
              invitations: [{ invitee: "ada@example.test", role: "member" }],
            },
          };
        }
        // The group ops (`lib/workspaces/groupOps.ts`): one group, @homer-team-leads, naming Bart, shared with 3 items.
        if (body.op === "groups") return { members: { ok: true, groups: [{ name: "homer-team-leads", label: "leads", members: [{ handle: "bart", live: true }], shared: 3 }] } };
        if (body.op === "make_group") return { members: { ok: true, done: "made", group: `@homer-team-${body.group}` } };
        if (["group_add", "group_remove", "delete_group"].includes(body.op)) {
          const done = { group_add: "added", group_remove: "removed", delete_group: "deleted" }[body.op];
          return {
            members: {
              ok: true,
              done,
              group: `@${String(body.group).replace(/^@/, "")}`,
              ...(body.who === undefined ? {} : { who: body.who }),
              ...(body.op === "group_add" ? { shared: 3 } : {}),
            },
          };
        }
        if (body.who === "@homer") return { members: { ok: false, message: "@homer is an owner of this workspace. Co-owners stay in the Context app → Settings → People & sharing → Members." } };
        if (body.op === "set_role") return { members: { ok: true, done: "role", who: body.who, role: body.role } };
        return { members: { ok: true, done: body.op === "remove" ? "removed" : "cancelled", who: body.who } };
      }
      case "/gateway/workspaces/invitations": {
        // As `gatewayWorkspacesInvitationsHandler`: the person's own, from their personal workspace as its owner.
        const cleared = await clear(body);
        if (!cleared) return { invitations: null };
        calls.push({ path, userId: cleared.grant.userId, workspaceId: cleared.entry.workspaceId, slug: body.slug, answer: body.answer });
        if (cleared.entry.kind !== "personal" || cleared.entry.role !== "owner") {
          return { invitations: { ok: false, message: "Invitations are answered from the person's own workspace, by them." } };
        }
        const mine = invitations.get(cleared.grant.userId) ?? [];
        if (body.slug === undefined) return { invitations: { ok: true, list: mine } };
        const found = mine.find((row) => row.slug === body.slug);
        if (!found) return { invitations: { ok: false, message: "There is no invitation waiting for this person to that workspace." } };
        invitations.set(cleared.grant.userId, mine.filter((row) => row !== found));
        return { invitations: { ok: true, answered: body.answer, workspace: found } };
      }
      case "/gateway/workspaces/connect-google": {
        const cleared = await clear(body);
        if (!cleared) return { google: null };
        calls.push({ path, userId: cleared.grant.userId, workspaceId: cleared.entry.workspaceId, kind: body.kind });
        if (cleared.entry.kind !== "personal" || cleared.entry.role !== "owner") {
          return { google: { ok: false, message: "Google connects only to your own personal workspace, by its owner." } };
        }
        return { google: { ok: true, url: `https://app.context.test/console/@${cleared.entry.slug}?settings=integrations` } };
      }
      case "/gateway/account/name": {
        // As `gatewayAccountNameHandler`: a person's own texting grant only; `check` previews, `username` changes.
        const grant = await grantForAccessToken(body.accessToken);
        if (!grant || grant.clientId !== "context_texts" || grant.texGroup !== undefined) return { status: "refused" };
        const home = workspaces.get(grant.workspaceId);
        const state = usernames.get(grant.userId) ?? { username: home?.slug, formerNames: [], changes: 0 };
        const refusal = (wanted) => {
          if (wanted === state.username) return { code: "USERNAME_UNCHANGED", message: "That is already your username." };
          if (state.changes >= 2) return { code: "USERNAME_CHANGES_USED", message: "A username can be changed 2 times, and yours has been." };
          if (state.formerNames.includes(wanted)) return null;
          const problem = nameProblem(wanted);
          return problem ? { code: "NAME_UNAVAILABLE", message: problem } : null;
        };
        const shown = () => ({ username: state.username, formerNames: state.formerNames, changesLeft: 2 - state.changes });
        if (typeof body.username === "string") {
          calls.push({ path, userId: grant.userId, username: body.username });
          const refused = refusal(body.username);
          if (refused) return { status: "not_changed", refusal: refused };
          state.formerNames = [...state.formerNames.filter((name) => name !== body.username), state.username];
          state.username = body.username;
          state.changes += 1;
          usernames.set(grant.userId, state);
          return { status: "done", username: shown() };
        }
        const refused = typeof body.check === "string" ? refusal(body.check) : null;
        return {
          status: "done",
          name: null,
          ...(typeof body.check === "string" ? { username: { state: shown(), wanted: refused ? null : body.check, refusal: refused } } : {}),
        };
      }
      default:
        return undefined;
    }
  }

  const invite = (userId, row) => invitations.set(userId, [...(invitations.get(userId) ?? []), row]);
  return { handle, calls, invite, usernames };
}
