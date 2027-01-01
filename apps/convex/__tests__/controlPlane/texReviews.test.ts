/**
 * What Context still answers for Tex's review of a finished conversation (`functions/texReviews.ts`,
 * `lib/gatewayRoutes/texReview.ts`), since the Tex/Context split (2026-11-30): the facts a review is decided on (its
 * people by id, each with whether they are on the team, and its own turns' spend), and the filing of the notes Tex's
 * Worker rendered, at paths Context picks. The tier rule, the scores rows and the sharing yeses are Tex's.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. `onTheTeam` ignoring the pinned workspace's members. → "anybody with a membership in the pinned workspace is on
 *     the team" fails.
 *  2. `conversationSpend` reading every grant's turns. → "the facts carry what the conversation's own turns cost"
 *     fails: bob's turn is counted.
 *  3. A staff address counted without its verification. → "a staff address that was never verified" fails.
 *  4. The old filing modes still recording a row. → "the old filing asks answer nothing" fails.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { PINNED_CONTEXT_SLUG } from "@context/shared";

vi.setConfig({ testTimeout: 30_000 });
vi.mock("../../functions/lib/workspaceObjects/rowNames", async () => {
  const rows = await import("../rowNames.helpers");
  return { rowNamesFromObject: rows.rowNamesFromRows, everyAccountNames: rows.everyAccountFromRows };
});

import type { Id } from "../../_generated/dataModel";
import { internal } from "../../_generated/api";
import { parseScores, reviewNotePath } from "../../functions/lib/feedback/texReviewNote";
import { PRIVACY_KEY } from "../../functions/lib/privacy";
import { LEGACY_PARA_FOLDERS } from "../../functions/lib/scaffold";
import { memoryS3, type MemoryS3 } from "../storeStub.helpers";
import { addMember, copyTree, createUser, createWorkspace, gatewayPost, seedStorageBinding, type TestConvex } from "../fixtures.helpers";
import { ACCESS_A, bodyOf, twoConnectedTenants } from "./fixtures.helpers";
import { answerRowNamesFrom } from "../rowNames.helpers";
import { renderPrivacyManifestForFolders } from "../seededRules.helpers";

const PINNED_BUCKET = "pinned-context";
const SCORES = { goal: 4, independence: 3, turns: 5, friendly: 6, calm: 2 };

let backend: MemoryS3;

beforeEach(() => {
  vi.stubEnv("ADMIN_EMAILS", "staff@example.invalid");
  backend = memoryS3(PINNED_BUCKET);
  vi.stubGlobal("fetch", async (input: URL | RequestInfo, init?: RequestInit) => await backend.fetchImpl(input, init));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function world() {
  const tenants = await twoConnectedTenants();
  const { t, alice, bob, grantA } = tenants;
  answerRowNamesFrom(t);
  const staff = await createUser(t, "staff@example.invalid");
  const pinned = await createWorkspace(t, staff, PINNED_CONTEXT_SLUG, { kind: "shared", displayName: "Context" });
  backend.seed(PRIVACY_KEY, renderPrivacyManifestForFolders(LEGACY_PARA_FOLDERS));
  backend.seed("index.md", "# Context\n");
  backend.seed("areas/README.md", "# Areas\n");
  await seedStorageBinding(t, { workspaceId: pinned, boundBy: staff, bucket: PINNED_BUCKET });
  await copyTree(t, pinned);
  await t.run(async (ctx) => {
    // Tex's own clients and grant, as `textLinks.ts` and `textGroups.ts` make them.
    for (const [clientId, clientName] of [["context_texts", "Tex"], ["context_texts_group", "Tex (group chats)"]]) {
      await ctx.db.insert("oauthClients", {
        clientId: clientId!,
        clientName: clientName!,
        redirectUris: [],
        hashedClientSecret: null,
        tokenEndpointAuthMethod: "none",
        grantTypes: [],
        responseTypes: [],
        createdAt: Date.now(),
      });
    }
    await ctx.db.patch(grantA, { clientId: "context_texts" });
    await ctx.db.insert("names", { name: "alice-handle", kind: "user", userId: alice, claimedBy: alice, claimedAt: Date.now() });
    await ctx.db.insert("names", { name: "bob-handle", kind: "user", userId: bob, claimedBy: bob, claimedAt: Date.now() });
  });
  return { ...tenants, staff, pinned };
}

async function review(t: TestConvex, body: Record<string, unknown>) {
  return await bodyOf(await gatewayPost(t, "/gateway/tex-review", { accessToken: ACCESS_A, ...body }));
}

async function notesIn(t: TestConvex, workspaceId: Id<"workspaces">): Promise<string[]> {
  const result = await t.action(internal.functions.files.runFileOperation, { workspaceId, scope: "private", operation: { kind: "manifest" } });
  return result.kind === "manifest" ? result.entries.map((entry) => entry.path) : [];
}

async function readNote(t: TestConvex, workspaceId: Id<"workspaces">, path: string): Promise<string> {
  const result = await t.action(internal.functions.files.runFileOperation, { workspaceId, scope: "private", operation: { kind: "read", path } });
  return result.kind === "file" ? result.text : "";
}

const reviews = (paths: string[]) => paths.filter((path) => path.includes("/tex-reviews/") && !path.includes("/scores/"));
const scoreNotes = (paths: string[]) => paths.filter((path) => path.includes("/tex-reviews/scores/"));

/** Make the grant a group chat's, with `others` in it besides its tagger. */
async function asGroup(t: TestConvex, grantId: Id<"oauthGrants">, others: Id<"users">[]) {
  await t.run(async (ctx) => {
    const grant = await ctx.db.get(grantId);
    const groupId = await ctx.db.insert("textGroups", { groupKey: "f".repeat(64), workspaceId: grant!.workspaceId, lastSeenAt: Date.now() });
    await ctx.db.patch(grantId, { clientId: "context_texts_group", texGroup: { groupId, coViewerIds: others, meterWorkspaceId: grant!.workspaceId } });
  });
}

describe("the facts a review is decided on", () => {
  const factsOf = async (t: TestConvex) => ((await review(t, { mode: "facts" })) as { facts: Record<string, any> }).facts;

  test("anybody with a membership in the pinned workspace is on the team, without being staff", async () => {
    const { t, pinned, staff, alice } = await world();
    expect((await factsOf(t)).people).toEqual([{ userId: alice, team: false }]);
    await addMember(t, pinned, alice, "member", staff);
    expect((await factsOf(t)).people).toEqual([{ userId: alice, team: true }]);
  });

  test("a staff address that was never verified is not staff", async () => {
    const { t, alice } = await world();
    vi.stubEnv("ADMIN_EMAILS", "staff@example.invalid alice@example.invalid");
    expect((await factsOf(t)).sender.team).toBe(true);
    await t.run((ctx) => ctx.db.patch(alice, { emailVerificationTime: undefined }));
    expect((await factsOf(t)).sender.team).toBe(false);
  });

  test("a grant that is not Tex's, or no token, answers nothing", async () => {
    const { t, grantA } = await world();
    expect(await bodyOf(await gatewayPost(t, "/gateway/tex-review", { mode: "facts" }))).toEqual({ review: null });
    await t.run((ctx) => ctx.db.patch(grantA, { clientId: "some_other_client" }));
    expect(JSON.stringify(await review(t, { mode: "facts" }))).not.toMatch(/userId/);
  });

  test("the old filing asks answer nothing and keep nothing", async () => {
    const { t, pinned } = await world();
    for (const body of [{ mode: "tier" }, { reason: "ended", scores: SCORES }, { reason: "shared", scores: SCORES }]) {
      expect(await review(t, body)).toEqual({ review: null });
    }
    expect(await notesIn(t, pinned)).not.toContain(expect.stringContaining("tex-reviews"));
  });

  test("the facts carry what the conversation's own turns cost, never another grant's", async () => {
    const { t, grantA, grantB } = await world();
    const turn = async (grantId: Id<"oauthGrants">, model: string, costMicroUsd: number, ago: number) =>
      await t.run(async (ctx) => {
        const grant = await ctx.db.get(grantId);
        await ctx.db.insert("agentTurns", {
          workspaceId: grant!.workspaceId,
          grantId,
          client: "texts",
          provider: "anthropic",
          model,
          outcome: "answered",
          at: Date.now() - ago,
          ms: 1_000,
          modelMs: 900,
          toolMs: 100,
          rounds: 1,
          inputTokens: 10,
          outputTokens: 10,
          costMicroUsd,
          trace: [],
        });
      });
    await turn(grantA, "anthropic/claude-haiku-5-5", 900, 60_000);
    await turn(grantA, "anthropic/claude-opus-5-5", 15_000, 120_000);
    // Older than the two texts reviewed, and another person's: neither counts.
    await turn(grantA, "anthropic/claude-haiku-5-5", 1_000_000, 180_000);
    await turn(grantB, "anthropic/claude-haiku-5-5", 2_000_000, 30_000);
    const { facts } = (await review(t, { mode: "facts", texts: 2 })) as { facts: Record<string, any> };
    expect(facts.spend).toEqual({ costMicroUsd: 15_900, thought: true });
  });

});

describe("the review note's path", () => {
  test("a review note's path is Context's, from its time, calm score and id", () => {
    expect(reviewNotePath("areas/tex-reviews", { now: Date.UTC(2026, 9, 24, 16, 31), scores: SCORES, id: "abcdef123" })).toBe("areas/tex-reviews/2026-10-24 1631 calm 2 abcdef.md");
  });

  test("scores must be whole numbers 1 to 10", () => {
    expect(parseScores(SCORES)).toEqual(SCORES);
    expect(parseScores({ ...SCORES, calm: 0 })).toBeNull();
    expect(parseScores({ ...SCORES, calm: 2.5 })).toBeNull();
    expect(parseScores({ goal: 5 })).toBeNull();
  });
});

/**
 * The review decided in Tex's Worker (the Tex/Context split, 2026-11-30): Context answers the facts, by id and team
 * only, and files the notes Tex rendered at paths Context picks, putting the handles in itself.
 *
 * Sabotage record: the scores note's day taken without its date check → "a note lands where Context puts it" fails.
 * Door side (apps/mcp `texReviewDoor.test.mjs`): a note passed through unfiltered fails there.
 */
describe("a review decided in Tex's Worker", () => {
  test("the facts name people by id and team only, and say whether the sender is new", async () => {
    const { t, alice, bob, grantA, aliceWs } = await world();
    vi.stubEnv("ADMIN_EMAILS", "staff@example.invalid alice@example.invalid");
    await addMember(t, aliceWs, bob, "member", alice);
    await asGroup(t, grantA, [bob]);
    const { facts } = (await review(t, { mode: "facts", texts: 2 })) as { facts: Record<string, any> };
    expect(facts.kind).toBe("group");
    expect(facts.sender).toEqual({ userId: alice, team: true, new: true });
    expect(facts.people).toEqual([
      { userId: alice, team: true },
      { userId: bob, team: false },
    ]);
    expect(facts.filing).toBe(true);
    expect(JSON.stringify(facts)).not.toMatch(/handle|@|example\.invalid|ws_/);
  });

  test("a note lands where Context puts it, a full review's handles put in by Context", async () => {
    const { t, pinned } = await world();
    const body = "---\nsource: tex-self-review\npeople: {{people}}\n---\n\n# A review\n";
    expect(await review(t, { mode: "note", note: "review", now: Date.UTC(2026, 10, 30, 16, 31), scores: SCORES, id: "a1b2c3d4", body, path: "elsewhere/x.md" })).toEqual({ filed: true });
    const [path] = reviews(await notesIn(t, pinned));
    expect(path).toBe("areas/tex-reviews/2026-11-30 1631 calm 2 a1b2c3.md");
    expect(await readNote(t, pinned, path!)).toContain('people: ["@alice-handle"]');
    expect(await review(t, { mode: "note", note: "scores", day: "2026-11-30", body: "# Scores\n" })).toEqual({ filed: true });
    expect(scoreNotes(await notesIn(t, pinned))).toEqual(["areas/tex-reviews/scores/2026-11-30.md"]);
    expect(await review(t, { mode: "note", note: "scores", day: "../../x", body: "# Scores\n" })).toEqual({ filed: false, refused: "invalid" });
    expect(await review(t, { mode: "note", note: "review", now: 1, scores: SCORES, id: "../x", body })).toEqual({ filed: false, refused: "invalid" });
  });
});
