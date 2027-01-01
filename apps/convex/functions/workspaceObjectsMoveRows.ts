/**
 * The control plane's side of opening a new workspace in its workspace object (`workspaceObjectsMove.ts`): the facts
 * a run starts from, the lease that keeps two runs off one workspace, and the census of where every workspace
 * stands. Counts and closed words only, never a key, a path, a handle or a body: the census prints in a public log.
 */

import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type DatabaseReader } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { bindingIsManaged } from "./lib/billing/plan";
import { missedFirstTexts } from "./lib/scaffold/missedTexts";

type Storage = "none" | "own" | "managed";

interface MoveFacts {
  /** Gone workspaces are not opened. */
  exists: boolean;
  storage: Storage;
  personal: boolean;
  /** Whether a personal workspace has its one owner, whose person scope its object holds. */
  hasPerson: boolean;
  notes: "bucket" | "dual" | "object";
  access: "convex" | "dual" | "object";
  personAccess: "convex" | "dual" | "object";
  texting: "convex" | "object";
  /** Its first notes may have no text in its object yet (`lib/scaffold/fillTexts.ts`). */
  firstTexts: boolean;
}

/** What is left to open, or `null` for a workspace wholly in its object. */
function unopened(facts: MoveFacts): "notes" | "access" | "texting" | null {
  if (facts.notes !== "object") return "notes";
  const person = facts.personal && facts.hasPerson;
  if (facts.access !== "object" || (person && facts.personAccess !== "object")) return "access";
  return person && facts.texting !== "object" ? "texting" : null;
}

/** How long one run holds a workspace before another may take it. */
export const MOVE_LEASE_MS = 2 * 60 * 1000;
/** How long after a step that did not finish (a difference, an unreachable object) the sweep tries it again. */
export const MOVE_RETRY_MS = 60 * 60 * 1000;
/** The most workspaces a census or a sweep reads: far past production's, and inside one query's reads. */
const MAX_WORKSPACES = 4000;

async function recordOf(db: DatabaseReader, workspaceId: Id<"workspaces">): Promise<Doc<"workspaceObjectHomes"> | null> {
  return await db
    .query("workspaceObjectHomes")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
}

async function factsOf(db: DatabaseReader, workspace: Doc<"workspaces"> | null, workspaceId: Id<"workspaces">, known?: Doc<"workspaceObjectHomes"> | null): Promise<MoveFacts & { record: Doc<"workspaceObjectHomes"> | null }> {
  const record = known === undefined ? await recordOf(db, workspaceId) : known;
  const binding = await db
    .query("storageBindings")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .first();
  const storage: Storage = binding === null ? "none" : bindingIsManaged(binding, workspaceId) ? "managed" : "own";
  const personal = workspace?.kind === "personal";
  let hasPerson = false;
  if (personal) {
    const owners = (
      await db
        .query("workspaceMembers")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .take(10)
    ).filter((member) => member.role === "owner");
    hasPerson = owners.length === 1;
  }
  return {
    record,
    exists: workspace !== null,
    storage,
    personal,
    hasPerson,
    notes: record?.home ?? "bucket",
    access: record?.access ?? "convex",
    personAccess: record?.personAccess ?? "convex",
    texting: record?.texting ?? "convex",
    firstTexts: missedFirstTexts(workspace, record),
  };
}

const factsValidator = v.object({
  exists: v.boolean(),
  storage: v.union(v.literal("none"), v.literal("own"), v.literal("managed")),
  personal: v.boolean(),
  hasPerson: v.boolean(),
  notes: v.union(v.literal("bucket"), v.literal("dual"), v.literal("object")),
  access: v.union(v.literal("convex"), v.literal("dual"), v.literal("object")),
  personAccess: v.union(v.literal("convex"), v.literal("dual"), v.literal("object")),
  texting: v.union(v.literal("convex"), v.literal("object")),
  firstTexts: v.boolean(),
});

/** What one step of `workspaceId`'s move is chosen from. */
export const factsFor = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: factsValidator,
  handler: async (ctx, { workspaceId }) => {
    const { record: _record, ...facts } = await factsOf(ctx.db, await ctx.db.get(workspaceId), workspaceId);
    return facts;
  },
});

/**
 * Takes `workspaceId` for one run until `until`, or answers false while another run holds it. A workspace with no
 * record yet (never armed) has nothing to lease: its first step writes the record, and arming twice is harmless.
 */
export const claimMove = internalMutation({
  args: { workspaceId: v.id("workspaces"), now: v.number(), until: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { workspaceId, now, until }) => {
    const record = await recordOf(ctx.db, workspaceId);
    if (record === null) return true;
    if (record.moveLeaseUntil !== undefined && record.moveLeaseUntil > now) return false;
    await ctx.db.patch(record._id, { moveLeaseUntil: until });
    return true;
  },
});

/** Hands the lease back with how the run ended: `note` is a closed word (`done`, `parity_differs`, …). */
export const releaseMove = internalMutation({
  args: { workspaceId: v.id("workspaces"), now: v.number(), note: v.string() },
  returns: v.null(),
  handler: async (ctx, { workspaceId, now, note }) => {
    const record = await recordOf(ctx.db, workspaceId);
    if (record !== null) await ctx.db.patch(record._id, { moveLeaseUntil: undefined, moveTriedAt: now, moveNote: note.slice(0, 60) });
    return null;
  },
});

/** The sweep only needs storage and membership for a possible move. Keep the census and each actual move on full facts. */
export async function moveCandidates(db: DatabaseReader, now: number): Promise<Id<"workspaces">[]> {
  const ids: Id<"workspaces">[] = [];
  const textsOnly: Id<"workspaces">[] = [];
  /** With no storage yet, so only their person to open. No run is recorded for these, so they never go before the rest. */
  const people: Id<"workspaces">[] = [];
  // Newest first: one opened a moment ago is the likeliest to be waited for.
  for (const workspace of await db.query("workspaces").order("desc").take(MAX_WORKSPACES)) {
    const record = await recordOf(db, workspace._id);
    if (record?.moveLeaseUntil !== undefined && record.moveLeaseUntil > now) continue;
    if (record?.moveTriedAt !== undefined && now - record.moveTriedAt < MOVE_RETRY_MS) continue;
    // A personal workspace might have its own person, so skip only if even
    // that person's access and texting are already on the object.
    if (!missedFirstTexts(workspace, record) && record?.home === "object" && record.access === "object" &&
        (workspace.kind !== "personal" || (record.personAccess === "object" && record.texting === "object"))) continue;
    const facts = await factsOf(db, workspace, workspace._id, record);
    if (facts.storage === "none") {
      if (facts.personal && facts.hasPerson && (facts.personAccess !== "object" || facts.texting !== "object")) people.push(workspace._id);
      continue;
    }
    if (facts.notes !== "object") continue;
    if (unopened(facts) !== null) ids.push(workspace._id);
    else if (facts.firstTexts) textsOnly.push(workspace._id);
  }
  // One nobody can use yet goes before any that is only looked at.
  return [...ids, ...textsOnly, ...people];
}

export const toMove = internalQuery({
  args: { now: v.number() },
  returns: v.array(v.id("workspaces")),
  handler: (ctx, { now }) => moveCandidates(ctx.db, now),
});

const homeCounts = () => ({ bucket: 0, dual: 0, object: 0 });
const accessCounts = () => ({ convex: 0, dual: 0, object: 0 });

/**
 * Where every workspace stands, in counts only: storage by kind, each switch by home, how many are wholly on their
 * object, and the last run's word for those that are not.
 */
export const census = internalQuery({
  args: {},
  returns: v.any(),
  handler: async (ctx) => {
    const counts = {
      workspaces: 0,
      storage: { none: 0, own: 0, managed: 0 },
      /** Of those with storage (managed or their own): wholly on their object, and the next step for the rest. */
      moved: 0,
      notMoved: 0,
      /** With storage, and its first notes' texts not looked for yet (`lib/scaffold/missedTexts.ts`). */
      firstTextsLeft: 0,
      next: {} as Record<string, number>,
      lastNote: {} as Record<string, number>,
      notes: homeCounts(),
      access: accessCounts(),
      personAccess: accessCounts(),
      texting: { convex: 0, object: 0 },
      /** Own-storage workspaces by notes home, also counted in `notes`: they move like managed ones since 2026-11-22. */
      ownNotes: homeCounts(),
      /**
       * Workspaces by how many live folders do the `tex` job: two or more is a state the job rules never leave, in which
       * the workspace object asks the control plane where a new Tex note goes (`apps/mcp/src/workspaceStore/
       * lookupMiss.js` `texFolderOf`). Counts only.
       */
      texFolders: { none: 0, one: 0, many: 0 },
      /** Members of somebody's workspace by whether they have one of their own, whose object answers who they are. */
      people: { withOwn: 0, withoutOwn: 0 },
    };
    const own = new Set<string>();
    const members = new Set<string>();
    const personal = new Set<string>();
    for (const workspace of await ctx.db.query("workspaces").take(MAX_WORKSPACES)) {
      const facts = await factsOf(ctx.db, workspace, workspace._id);
      counts.workspaces += 1;
      if (facts.personal) personal.add(workspace._id);
      counts.storage[facts.storage] += 1;
      const tex = (
        await ctx.db
          .query("nodes")
          .withIndex("by_workspace_role", (q) => q.eq("workspaceId", workspace._id).eq("role", "tex"))
          .take(8)
      ).filter((row) => row.goneAt === undefined && row.kind === "folder").length;
      counts.texFolders[tex === 0 ? "none" : tex === 1 ? "one" : "many"] += 1;
      if (facts.storage === "own") counts.ownNotes[facts.notes] += 1;
      if (facts.storage === "none") continue;
      counts.notes[facts.notes] += 1;
      if (facts.firstTexts) counts.firstTextsLeft += 1;
      counts.access[facts.access] += 1;
      if (facts.personal && facts.hasPerson) {
        counts.personAccess[facts.personAccess] += 1;
        counts.texting[facts.texting] += 1;
      }
      const step = unopened(facts);
      if (step === null) counts.moved += 1;
      else {
        counts.notMoved += 1;
        counts.next[step] = (counts.next[step] ?? 0) + 1;
        const note = facts.record?.moveNote ?? "never_tried";
        counts.lastNote[note] = (counts.lastNote[note] ?? 0) + 1;
      }
    }
    for (const member of await ctx.db.query("workspaceMembers").take(MAX_WORKSPACES)) {
      members.add(member.userId);
      if (member.role === "owner" && personal.has(member.workspaceId)) own.add(member.userId);
    }
    counts.people = { withOwn: own.size, withoutOwn: members.size - own.size };
    return counts;
  },
});
