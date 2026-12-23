/**
 * The persona fixtures: five people with personal workspaces and three shared team workspaces, with their members.
 *
 * Shared by the staging seed (`functions/stagingPersonas.ts`, `prepare`) and the per-branch preview seed
 * (`functions/seed.ts`, `preview`). Each caller keeps its own guard. This module guards nothing, so the same
 * rows are made whichever deployment asks for them.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { parseAdminEmails } from "./admin";
import { claimName, findName } from "./nameClaims";
import { seedIngestionSettings } from "./ingestionStore";
import { keyIfBornEmpty } from "./noteIds/born";
import { groupRuleAOn, liveReach, type ReachRow } from "./textGroupReach";

/**
 * The Lab's made-up people, which a preview's Lab test chats used to add (`@lab-world.invalid`). The Lab has left
 * Context, but a preview made before that may still hold some, so a reset still removes them.
 */
function isLabWorldEmail(email: string | undefined | null): boolean {
  return typeof email === "string" && email.toLowerCase().endsWith("@lab-world.invalid");
}

export const PERSONAS = ["alpha", "beta", "gamma", "delta", "epsilon"] as const;
export type Persona = typeof PERSONAS[number];
type Role = "owner" | "editor" | "member";
type Fixture = {
  slug: string;
  name: string;
  owner: Persona;
  kind: "personal" | "shared";
  roles: Partial<Record<Persona, Role>>;
  vouchedByStaff?: true;
};
export const FIXTURES: Fixture[] = [
  { slug: "alpha", name: "Alpha Morgan", owner: "alpha", kind: "personal", roles: { alpha: "owner" } },
  { slug: "delta", name: "Delta Brooks", owner: "delta", kind: "personal", roles: { delta: "owner" } },
  { slug: "context-lc", name: "Context.LC", owner: "alpha", kind: "shared", roles: { alpha: "owner" }, vouchedByStaff: true },
  { slug: "lumio", name: "Lumio", owner: "alpha", kind: "shared", roles: { alpha: "owner", beta: "editor", gamma: "member" } },
  { slug: "maison-solenne", name: "Maison Solenne", owner: "delta", kind: "shared", roles: { delta: "owner", alpha: "editor", beta: "member" } },
  { slug: "common-ground", name: "Common Ground", owner: "delta", kind: "shared", roles: { delta: "owner", beta: "editor", gamma: "member" } },
];
const displayNames = ["Alpha Morgan", "Beta Chen", "Gamma Ellis", "Delta Brooks", "Epsilon Reed"];

/**
 * Create or repair every fixture. Idempotent: a second run finds each row by its name claim and its
 * membership and adds nothing. Throws, having written nothing it cannot roll back, on a name collision or a
 * non-fixture member a reset would remove; Convex rolls the whole mutation back when it throws.
 */
export async function seedPersonaWorkspaces(
  ctx: MutationCtx,
  { reset, only }: { reset?: boolean; only?: string[] },
): Promise<{ workspaces: { slug: string; workspaceId: Id<"workspaces">; owner: Persona }[] }> {
  const now = Date.now();
  const users = {} as Record<Persona, Id<"users">>;
  for (const [i, persona] of PERSONAS.entries()) {
    const email = `${persona}@supa.media`;
    const existing = await ctx.db.query("users").withIndex("by_email", q => q.eq("email", email)).unique();
    users[persona] = existing?._id ?? await ctx.db.insert("users", {
      email, emailVerificationTime: now, name: displayNames[i], isActive: true, createdAt: now,
    });
  }
  // `only` seeds just the named fixtures (the Rule A QA chat needs Lumio alone), so a staging whose pinned workspace was
  // made under another voucher still gets it; the voucher check stays whole for every fixture that is seeded.
  const fixtures = only ? FIXTURES.filter(f => only.includes(f.slug)) : FIXTURES;
  const adminEmails = parseAdminEmails(process.env.ADMIN_EMAILS);
  const staffEmail = [...adminEmails].sort()[0];
  if (!staffEmail && fixtures.some(f => f.vouchedByStaff)) throw new Error("Staging personas require at least one ADMIN_EMAILS entry for @context-lc.");
  const existingStaff = staffEmail ? await ctx.db.query("users").withIndex("by_email", q => q.eq("email", staffEmail)).unique() : null;
  const staffUserId = existingStaff?._id ?? (staffEmail ? await ctx.db.insert("users", {
    email: staffEmail, emailVerificationTime: now, name: "Context Staff", isActive: true, createdAt: now,
  }) : undefined);
  const workspaces: { slug: string; workspaceId: Id<"workspaces">; owner: Persona }[] = [];
  for (const fixture of fixtures) {
    const claim = await findName(ctx, fixture.slug);
    let workspaceId = claim?.workspaceId;
    const workspace = workspaceId ? await ctx.db.get(workspaceId) : null;
    // The pinned workspace was vouched for by whoever was first in ADMIN_EMAILS
    // when it was made. A staff list that has since grown keeps it the same
    // workspace: any staff creator is still its voucher, never an outsider.
    const creatorEmail = workspace ? (await ctx.db.get(workspace.createdBy))?.email : undefined;
    const stillStaff = fixture.vouchedByStaff && workspace && creatorEmail !== undefined && adminEmails.has(creatorEmail.toLowerCase());
    const creator = stillStaff ? workspace.createdBy : fixture.vouchedByStaff ? staffUserId! : users[fixture.owner];
    if (claim) {
      if (!workspace || workspace.createdBy !== creator || workspace.kind !== fixture.kind) {
        throw new Error(`Fixture name collision: ${fixture.slug}; nothing was changed.`);
      }
    } else {
      workspaceId = await ctx.db.insert("workspaces", {
        slug: fixture.slug, displayName: fixture.name, createdBy: creator,
        kind: fixture.kind, structureTemplate: "para", createdAt: now, updatedAt: now,
      });
      await claimName(ctx, fixture.slug, creator, { kind: "workspace", workspaceId }, fixture.slug === "alpha" ? { stagingPersona: "alpha" } : {});
    }
    const id = workspaceId!;
    const memberships = await ctx.db.query("workspaceMembers").withIndex("by_workspace", q => q.eq("workspaceId", id)).collect();
    // A reset may remove fixture identities, never an unrelated teammate. The
    // official pinned workspace is allowed to accumulate real staff members,
    // so its reset only repairs the fixture personas and preserves the rest.
    // The Lab's made-up people (`isLabWorldEmail`) are a preview's own fixtures too: a reset removes them.
    const others = memberships.filter(m => !Object.values(users).includes(m.userId));
    const madeUp = new Set<Id<"users">>();
    for (const m of others) if (isLabWorldEmail((await ctx.db.get(m.userId))?.email)) madeUp.add(m.userId);
    if (!fixture.vouchedByStaff && others.some(m => !madeUp.has(m.userId))) {
      throw new Error(`Non-fixture member in ${fixture.slug}; refusing to reset their workspace.`);
    }
    if (reset) for (const m of others) if (madeUp.has(m.userId)) await ctx.db.delete(m._id);
    for (const persona of PERSONAS) {
      const role = fixture.roles[persona];
      const member = memberships.find(m => m.userId === users[persona]);
      if (role && !member) await ctx.db.insert("workspaceMembers", { workspaceId: id, userId: users[persona], role, joinedAt: now });
      else if (role && member && reset) await ctx.db.patch(member._id, { role });
      else if (!role && member && reset) await ctx.db.delete(member._id);
    }
    if (fixture.vouchedByStaff && creator !== users[fixture.owner]) {
      const staffMembership = memberships.find(m => m.userId === creator);
      if (!staffMembership) await ctx.db.insert("workspaceMembers", { workspaceId: id, userId: creator, role: "owner", joinedAt: now });
      else if (reset && staffMembership.role !== "owner") await ctx.db.patch(staffMembership._id, { role: "owner" });
    }
    if (!claim && fixture.kind === "personal") await seedIngestionSettings(ctx, { workspaceId: id, ownerUserId: users[fixture.owner], now });
    // Keyed like any new workspace (`lib/noteIds/born.ts`): a staging fixture made
    // before notes by id has no tree rows, so it starts keyed and empty, and the
    // seed script writes its notes again at their id keys.
    await keyIfBornEmpty(ctx, id);
    workspaces.push({ slug: fixture.slug, workspaceId: id, owner: fixture.owner });
  }
  const lumio = workspaces.find(w => w.slug === "lumio")!;
  const invitations = await ctx.db.query("workspaceInvitations").withIndex("by_workspace_status", q => q.eq("workspaceId", lumio.workspaceId).eq("status", "pending")).collect();
  const existing = invitations.find(i => i.invitee === "epsilon@supa.media");
  const epsilonMember = await ctx.db.query("workspaceMembers").withIndex("by_workspace_user", q => q.eq("workspaceId", lumio.workspaceId).eq("userId", users.epsilon)).unique();
  if (reset || (!epsilonMember && (!existing || existing.expiresAt <= now))) {
    if (existing) await ctx.db.patch(existing._id, { status: "revoked", respondedAt: now });
    await ctx.db.insert("workspaceInvitations", {
      workspaceId: lumio.workspaceId, inviteeKind: "email", invitee: "epsilon@supa.media", role: "editor",
      invitedBy: users.alpha, token: crypto.randomUUID(), status: "pending",
      expiresAt: now + 7 * 24 * 60 * 60 * 1000, createdAt: now,
    });
  }
  return { workspaces };
}

/**
 * The Rule A QA chat (SUPA-209, `docs/decisions/texting-assistant/group-rule-a.md`): one made-up group chat whose people
 * are Beta (an editor of Lumio) and Gamma (a view-only member), so QA has a two-access room on isolated staging.
 *
 * Its key is the sha256 of a fixture label, not of a real line and group id, so no real chat can collide with it. It
 * holds no phone numbers (`textGroups` never stores participants' numbers, and a guest number would put the chat back on
 * today's rule), is not marked `staging` (that marker is the simulator's chat, persona-only), and has no look scheduled.
 */
export const RULE_A_CHAT_KEY = "8bf692b498be48f499e433ec62891b8b9c8761413f9eb37888739c9f578af996";

type RoomRow = Omit<ReachRow, "workspace"> & { workspaceId: Id<"workspaces">; slug: string };

/**
 * Create or repair the Rule A QA chat, and return the room each of its people would read Lumio as on their own ask
 * (`liveReach` with the chat as the room, as a group grant resolves it). Idempotent: a second run finds the row by key
 * and only puts its reach back. Needs the persona fixtures first (`seedPersonaWorkspaces`).
 */
export async function seedRuleAChat(ctx: MutationCtx): Promise<{
  groupKey: string;
  chatId: Id<"textGroups">;
  covered: boolean;
  rooms: Record<"beta" | "gamma" | "alphaJoins", RoomRow[]>;
  users: Record<"alpha" | "beta" | "gamma", Id<"users">>;
}> {
  const userOf = async (persona: Persona) => {
    const user = await ctx.db.query("users").withIndex("by_email", q => q.eq("email", `${persona}@supa.media`)).unique();
    if (user === null) throw new Error(`Rule A chat: persona ${persona} is missing; seed the personas first.`);
    return user._id;
  };
  const alpha = await userOf("alpha");
  const beta = await userOf("beta");
  const gamma = await userOf("gamma");
  const lumio = (await findName(ctx, "lumio"))?.workspaceId;
  if (!lumio) throw new Error("Rule A chat: lumio is missing; seed the personas first.");
  const now = Date.now();
  const fields = { reach: [lumio], reachPeople: [beta, gamma], reachGuests: [], sponsorId: beta, lastSeenAt: now };
  const existing = await ctx.db.query("textGroups").withIndex("by_key", q => q.eq("groupKey", RULE_A_CHAT_KEY)).unique();
  const chatId = existing?._id ?? await ctx.db.insert("textGroups", { groupKey: RULE_A_CHAT_KEY, ...fields });
  if (existing) await ctx.db.patch(existing._id, fields);
  const room = { people: [beta, gamma], guests: [] };
  // The asker is the grant's own reader, as a group grant passes it (`textGroupHomeOnly.ts`), so `askerRole` is theirs.
  const roomOf = async (asker: Id<"users">) =>
    (await liveReach(ctx, [lumio], [asker], asker, [], now, false, room)).map(({ workspace, ...row }) => ({ ...row, workspaceId: workspace._id, slug: workspace.slug }));
  // `alphaJoins`: the room were Lumio's owner to ask in this chat, so QA can see `askerCanOpen` on a note only that owner opens.
  const rooms = { beta: await roomOf(beta), gamma: await roomOf(gamma), alphaJoins: await roomOf(alpha) };
  return { groupKey: RULE_A_CHAT_KEY, chatId, covered: await groupRuleAOn(ctx, [beta, gamma]), rooms, users: { alpha, beta, gamma } };
}
