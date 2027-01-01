import { afterEach, describe, expect, test, vi } from "vitest";
import { sessionSaid } from "./tokenSession.helpers";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { addMember, asUser, createUser, createWorkspace, gatewayPost } from "./fixtures.helpers";
import { migrate, pinnedWorld, PLAN, OLD_BUG, BENCH, GUIDE, SECRET, type PinnedWorld } from "./pinnedReaders.helpers";
import { hashToken } from "../functions/lib/crypto";
import { nodeAt } from "../functions/lib/nodes/paths";
import { homeGiven } from "./standIn/chatHomeRows.helpers";
import { usageWho } from "../functions/lib/textGroupUsage";
import { canSee } from "../functions/lib/privacy";

/**
 * A GROUP CHAT WITH NO SHARED WORKSPACE READS ITS HOME AND NOTHING ELSE (E1 of the guest-mode retirement, decided by
 * the owner, 2026-10-31; `docs/decisions/texting-assistant.md`).
 *
 * A chat that not everyone shares a workspace with, or a guest who tags Tex, is answered on a HOME-ONLY grant: it is
 * minted on the pinned workspace (`@context-lc`), reads only the chat's own home there (`tex/groups/<words>/`), reads
 * as the chat reads (`READS_AS_CHAT`), and is refused everything else. Its session is the home's row alone, and it
 * resolves only while the chat is not muted and the sponsor who pays for it may still text.
 *
 * ## Sabotage record (run by hand; each must fail a test here)
 *
 *   `homeOnlyRows` returning every pin row instead of the home  -> "reads its home and no other workspace" fails
 *   the pin's own `pinnedContextRow` appended to the home-only set -> "reads no other workspace" fails
 *   `READS_AS_CHAT` dropped from the home-only names            -> "the rules it reads by" fails
 *   the `homeOnly` branch dropped from `validateLiveGrantRecord` -> "a home-only grant needs no membership" fails
 *   `groupStillShares` home-only branch returning true           -> "a muted chat" and "a paused sponsor" fail
 *   a home-only grant read under a non-texts client              -> "not an ordinary pin reader" fails
 *   `ownText: senderUser !== null` (no routine check) in `homeOnlyTurn` -> "count for nobody" fails
 *   `textTokensAfter` keeping only the newest mint's token         -> "minted on the same grant before its turn ended" fails
 *   `args.kind === "group"` dropped from `recordAgentTurn`         -> "count for nobody" fails
 *   the account lookup dropped from the export                     -> "an account deleted since" fails
 *   `usageWho` ignoring `guestPhone`                             -> "a guest tagger is recorded by number" fails
 */

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "8F2C3D1A-A5B7-4E9F-8C1D-2A3B4C5D6E7F";
const ADA = "+15555550100";
const BO = "+15555550111";
/** A guest: a number in the chat with no account. */
const GUEST = "+15555550133";
const TESS_HOME_OTHER = "e".repeat(64);

type T = PinnedWorld["t"];

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` }, body: JSON.stringify(body) });
  return JSON.parse(await response.text()) as Record<string, unknown>;
}

async function texter(t: T, name: string, phone: string) {
  const userId = await createUser(t, `${name}@example.invalid`);
  await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  expect((await agentPost(t, "/agent-texts/link", { phone, code })).status).toBe("linked");
  return userId;
}

/** What Tex's Worker adds with `fd.groupEmailSenders` on. */
const ON = { emailSenders: true };

async function turn(t: T, sender: string, participants: string[], extra: Record<string, unknown> = {}) {
  return await agentPost(t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender, participants, mint: true, ...extra });
}

type SessionRow = { workspaceId: string; slug?: string; role?: string; grantedNames?: string[]; setupOnly?: true; chatHome?: string };
type Session = { defaultWorkspaceId: string; workspaces: SessionRow[] };

async function resolves(t: T, accessToken: string): Promise<Session | null> {
  const response = await sessionSaid(t, { accessToken });
  return ((await response.json()) as { session: Session | null }).session;
}

/**
 * The pinned world with Ada and Bo, each with an account, sharing a workspace of their own with nobody else. The
 * chat's guest is named by number only: no account, so nothing shared with the whole chat exists.
 */
async function world() {
  const w = await pinnedWorld();
  await migrate(w);
  const ada = await texter(w.t, "ada", ADA);
  const bo = await texter(w.t, "bo", BO);
  const studio = await createWorkspace(w.t, bo, "studio", { kind: "shared" });
  await addMember(w.t, studio, ada, "member");
  return { ...w, ada, bo, studio };
}

async function chatRow(t: T) {
  return await t.run(async (ctx) => (await ctx.db.query("textGroups").collect())[0] ?? null);
}

/** The home's folder for the one chat in the world, and its row's token. */
async function homeOf(w: PinnedWorld) {
  const chat = await chatRow(w.t);
  const folder = `tex/groups/${chat!.homeWords}`;
  const token = await w.t.run(async (ctx) => (await nodeAt(ctx.db, w.pinned, folder))?.noteId ?? null);
  return { folder, token };
}

/** The newest chat grant: each asker's turn mints on a grant of their own (`asker-reach.md`). */
async function grantOf(t: T) {
  return await t.run(async (ctx) => (await ctx.db.query("oauthGrants").collect()).filter((grant) => grant.texGroup !== undefined).sort((a, b) => b._creationTime - a._creationTime)[0] ?? null);
}

type Held = { folders: { prefix: string; visibility: string }[]; notes: { path: string; visibility: string }[]; readOnly?: { folders: string[]; notes: string[] } };

/** The rules the gateway holds for a session's one row, read as that chat reads. */
async function rulesFor(w: PinnedWorld, names: string[]): Promise<Held> {
  return await w.t.query(internal.functions.testRows.authority, { workspaceId: w.pinned, chatNames: names });
}

/** Whether the chat, holding `names`, reads `path` in the pin: the gateway's own `canSee`, on the rules it is given. */
function reads(held: Awaited<ReturnType<typeof rulesFor>>, names: string[], path: string): boolean {
  const rules = held.folders.map((rule) => ({ prefix: rule.prefix, vis: rule.visibility as never }));
  const overrides = new Map(held.notes.map((note) => [note.path, note.visibility as never] as const));
  return canSee(path, "team", rules, overrides, new Set(names.map((name) => name.replace(/^@/, ""))));
}

describe("a guest's tag in a chat with no shared workspace", () => {
  test("is answered from the chat's home on a home-only grant, as the guest it is", async () => {
    const w = await world();
    const answer = await turn(w.t, GUEST, [ADA, BO, GUEST, LINE]);
    expect(answer).toMatchObject({ status: "ready", slug: "context-lc", minted: true, guestTagger: expect.stringMatching(/^guest-[0-9a-f]{4}$/) });
    expect(answer.accessToken).toEqual(expect.any(String));
    const grant = await grantOf(w.t);
    expect(grant).toMatchObject({ workspaceId: w.pinned, texGroup: { homeOnly: true, guestPhone: GUEST } });
  });

  // 2026-12-25: a member whose iMessage sends from their Apple ID email was refused, so Tex never heard them.
  test("somebody texting from an email nobody has confirmed is answered as a guest", async () => {
    const w = await world();
    const email = "ada@elsewhere.invalid";
    const answer = await turn(w.t, email, [ADA, BO, email, LINE], ON);
    expect(answer).toMatchObject({ status: "ready", slug: "context-lc", minted: true, handle: "", guestTagger: expect.stringMatching(/^guest-[0-9a-f]{4}$/) });
    // Never told to text Tex on their own: a 1:1 from an email is not one Tex answers.
    expect(answer).not.toHaveProperty("ownChatLine");
    const grant = await grantOf(w.t);
    expect(grant).toMatchObject({ workspaceId: w.pinned, texGroup: { homeOnly: true, guestPhone: email } });
    expect(grant!.texGroup).not.toHaveProperty("taggerId");
    expect(grant!.texGroup).not.toHaveProperty("ownTagToken");
    for (const bad of ["ada", "ada@", "@example.invalid", "a b@example.invalid", "photon:x@example.invalid"]) {
      expect(await turn(w.t, bad, [ADA, BO, bad, LINE], ON)).toMatchObject({ status: "refused" });
    }
  });

  test("somebody texting from an email they confirmed is themselves, in any spelling", async () => {
    const w = await world();
    for (const email of ["ada@example.invalid", "Ada@Example.invalid"]) {
      const answer = await turn(w.t, email, [ADA, BO, GUEST, email, LINE], ON);
      expect(answer).toMatchObject({ status: "ready", minted: true, handle: "ada" });
      expect(answer).not.toHaveProperty("guestTagger");
      expect(await grantOf(w.t)).toMatchObject({ texGroup: { taggerId: w.ada } });
    }
  });

  // The attack: signing up with somebody else's address, never confirming it, then waiting for their texts; or two
  // accounts that both hold one. Neither says who is texting.
  test("an email that is not confirmed, or that two accounts hold, is nobody's: its sender stays a guest", async () => {
    const w = await world();
    const email = "ada@example.invalid";
    await w.t.run(async (ctx) => await ctx.db.patch(w.ada, { emailVerificationTime: undefined }));
    expect(await turn(w.t, email, [ADA, BO, email, LINE], ON)).toMatchObject({ handle: "", guestTagger: expect.any(String) });
    await w.t.run(async (ctx) => {
      await ctx.db.patch(w.ada, { emailVerificationTime: 1 });
      await ctx.db.patch(w.bo, { email, emailVerificationTime: 1 });
    });
    expect(await turn(w.t, email, [ADA, BO, email, LINE], ON)).toMatchObject({ handle: "", guestTagger: expect.any(String) });
  });

  // Urkel, 2026-12-25: with Tex's `fd.groupEmailSenders` off no email is matched, a member's included.
  test("without the request saying email senders are on, an email is nobody's: a member's in a phone's turn too", async () => {
    const w = await world();
    const email = "bo@example.invalid";
    // Ada texts from their number; Bo is in the chat by their confirmed email alone.
    const off = await turn(w.t, ADA, [ADA, email, LINE]);
    expect((off.guests as { phone: string }[]).map((guest) => guest.phone)).toEqual([email]);
    const on = await turn(w.t, ADA, [ADA, email, LINE], ON);
    expect(on.guests ?? []).toEqual([]);
    // Nor is an email sender themselves.
    expect(await turn(w.t, email, [ADA, email, LINE])).toMatchObject({ handle: "", guestTagger: expect.any(String) });
  });

  test("a chat whose people share a workspace but include a guest is not a shared chat: it is answered from the home", async () => {
    const w = await world();
    const answer = await turn(w.t, ADA, [ADA, BO, GUEST, LINE]);
    expect(answer).toMatchObject({ status: "ready", slug: "context-lc", minted: true });
    expect(await grantOf(w.t)).toMatchObject({ workspaceId: w.pinned, texGroup: { homeOnly: true, taggerId: w.ada } });
  });

  test("names each account here beside its handle, and every guest by label (Dev2, 2026-11-12: who is in this chat)", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      await ctx.db.patch(w.ada, { name: "Ada Lovelace" });
    });
    const answer = await turn(w.t, ADA, [ADA, BO, GUEST, LINE]);
    const names = answer.names as { phone: string; handle: string; name?: string }[];
    expect(names.find((entry) => entry.phone === ADA)).toMatchObject({ name: "Ada Lovelace" });
    expect(answer.guests).toEqual([{ phone: GUEST, label: expect.stringMatching(/^guest-[0-9a-f]{4}$/) }]);
  });

  test("with no pin on this deployment there is no home, so no grant is minted", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      await ctx.db.patch(w.pinned, { slug: "not-the-pin" });
    });
    const answer = await turn(w.t, GUEST, [ADA, BO, GUEST, LINE]);
    expect(answer.status).not.toBe("ready");
    expect(await grantOf(w.t)).toBeNull();
  });
});

describe("every turn of a chat runs on its home and its reach, whatever started it (the owner, 2026-11-12)", () => {
  // The Nov Babies chat of 2026-11-12: two finished research jobs reported into a chat with a guest in it, and both
  // reports were refused because a routine's turn (which a job's report is) needed a shared workspace.
  test("a routine's or a job report's turn in a chat with a guest gets the same home-only grant a tag does", async () => {
    const w = await world();
    const answer = await turn(w.t, ADA, [ADA, BO, GUEST, LINE], { routine: true });
    expect(answer).toMatchObject({ status: "ready", slug: "context-lc", minted: true, reach: [] });
    const session = await resolves(w.t, answer.accessToken as string);
    expect(session!.workspaces.map((entry) => entry.slug)).toEqual(["context-lc"]);
    expect(await grantOf(w.t)).toMatchObject({ workspaceId: w.pinned, texGroup: { homeOnly: true, taggerId: w.ada } });
  });

  test("a job a guest asked for reports on the home too, as the guest, and still reads nothing else", async () => {
    const w = await world();
    const answer = await turn(w.t, GUEST, [ADA, BO, GUEST, LINE], { routine: true });
    expect(answer).toMatchObject({ status: "ready", slug: "context-lc", minted: true, guestTagger: expect.stringMatching(/^guest-[0-9a-f]{4}$/) });
    expect(await grantOf(w.t)).toMatchObject({ workspaceId: w.pinned, texGroup: { homeOnly: true, guestPhone: GUEST } });
    const session = await resolves(w.t, answer.accessToken as string);
    expect(session!.workspaces.map((entry) => entry.workspaceId)).not.toContain(String(w.studio));
  });

  test("a routine in a chat whose people all share a workspace reaches it, as their tags do", async () => {
    const w = await world();
    const tagged = await turn(w.t, ADA, [ADA, BO, LINE]);
    const routine = await turn(w.t, ADA, [ADA, BO, LINE], { routine: true });
    expect(routine).toMatchObject({ status: "ready", reach: tagged.reach });
    expect(routine.reach).toEqual(["studio"]);
  });

  test("a command is still never a guest's to give", async () => {
    const w = await world();
    const answer = await turn(w.t, GUEST, [ADA, BO, GUEST, LINE], { mint: false, command: { kind: "share_mail", address: "a@example.invalid" } });
    expect(answer.status).not.toBe("ready");
  });
});

describe("what a home-only grant reads", () => {
  test("its own home, and nothing else of the pin: the rules it reads by open the home and close every other note", async () => {
    const w = await world();
    // A run nobody asked for, with a guest here, reads the home alone (a text reads its asker's: `textGroupAskerReach.test.ts`).
    const answer = await turn(w.t, ADA, [ADA, BO, GUEST, LINE], { routine: true });
    const session = await resolves(w.t, answer.accessToken as string);
    expect(session?.workspaces).toHaveLength(1);
    const [row] = session!.workspaces;
    const { folder, token } = await homeOf(w);
    expect(row).toMatchObject({ workspaceId: String(w.pinned), role: "editor", chatHome: folder });
    expect(row!.setupOnly).toBeUndefined();
    // READS_AS_CHAT, and the home's token to change it: never the names an account or a member holds.
    expect(row!.grantedNames).toEqual(expect.arrayContaining(["#reads-as-chat", `#${token}`, `#${token}!edit`]));
    expect(row!.grantedNames).not.toContain("#reads-as-guest");
    const held = await rulesFor(w, row!.grantedNames!);
    const ruleAt = (prefix: string) => held.folders.find((rule: { prefix: string }) => rule.prefix === prefix)?.visibility;
    expect(ruleAt(folder)).toBe("team");
    expect(reads(held, row!.grantedNames!, `${folder}/chat-note.md`)).toBe(true);
    // Every other note in the pin is closed to it, whatever its base: a team note, a members' note, a private one.
    for (const path of [GUIDE, PLAN, BENCH, OLD_BUG, SECRET, "guides/bug-reports.md", "index.md"]) {
      expect(reads(held, row!.grantedNames!, path), path).toBe(false);
    }
    expect(held.readOnly?.folders ?? []).not.toContain("guides");
  });

  test("another chat's home is closed to it", async () => {
    const w = await world();
    const answer = await turn(w.t, ADA, [ADA, BO, GUEST, LINE]);
    const other = await w.t.run(async (ctx) => {
      const chat = await ctx.db.insert("textGroups", { groupKey: TESS_HOME_OTHER, lastSeenAt: 1 });
      return await homeGiven(ctx as unknown as MutationCtx, (await ctx.db.get(chat))!, [w.tess], w.tess);
    });
    expect(other).toMatch(/^tex\/groups\//);
    const session = await resolves(w.t, answer.accessToken as string);
    const held = await rulesFor(w, session!.workspaces[0]!.grantedNames!);
    expect(held.folders.find((rule: { prefix: string }) => rule.prefix === other)?.visibility).toBe("private");
  });

  test("no other workspace: neither the chat's people's own workspaces nor, on a run nobody asked for, the one they share", async () => {
    const w = await world();
    const answer = await turn(w.t, ADA, [ADA, BO, GUEST, LINE], { routine: true });
    const session = await resolves(w.t, answer.accessToken as string);
    const slugs = session!.workspaces.map((entry) => entry.slug);
    expect(slugs).toEqual(["context-lc"]);
    expect(session!.workspaces.map((entry) => entry.workspaceId)).not.toContain(String(w.studio));
    // Ada's own ask reads only what the room can open: with a guest here, nothing past the home (the room ceiling,
    // 2026-11-28). Naming them opens her shared workspace and her own personal one, nobody else's.
    const plain = await resolves(w.t, (await turn(w.t, ADA, [ADA, BO, GUEST, LINE])).accessToken as string);
    expect(plain!.workspaces.map((entry) => entry.slug)).toEqual(["context-lc"]);
    const asked = await resolves(w.t, (await turn(w.t, ADA, [ADA, BO, GUEST, LINE], { named: ["ada", "studio", "bo"] })).accessToken as string);
    expect(asked!.workspaces.map((entry) => entry.slug)).toEqual(["context-lc", "ada", "studio"]);
  });

  test("it is not an ordinary pin reader: under any other client the grant resolves to nothing", async () => {
    const w = await world();
    const answer = await turn(w.t, ADA, [ADA, BO, GUEST, LINE]);
    // Presented as the MCP client the pin's readers use, the same grant must not read the pin as a guest does.
    await w.t.run(async (ctx) => {
      const row = (await ctx.db.query("oauthGrants").collect()).find((entry) => entry.texGroup !== undefined);
      await ctx.db.patch(row!._id, { clientId: "mcp_client_pinned" });
    });
    expect(await resolves(w.t, answer.accessToken as string)).toBeNull();
  });

});

describe("a home-only grant lives only as long as the chat may", () => {
  test("a muted chat ends it", async () => {
    const w = await world();
    const answer = await turn(w.t, ADA, [ADA, BO, GUEST, LINE]);
    expect(await resolves(w.t, answer.accessToken as string)).not.toBeNull();
    await turn(w.t, ADA, [ADA, BO, GUEST, LINE], { command: { kind: "stop" } });
    expect(await resolves(w.t, answer.accessToken as string)).toBeNull();
  });

  test("the sponsor who pays for it stops texting, and it ends", async () => {
    const w = await world();
    const answer = await turn(w.t, ADA, [ADA, BO, GUEST, LINE]);
    const sponsor = (await chatRow(w.t))!.sponsorId!;
    expect(sponsor).toBeDefined();
    await w.t.run(async (ctx) => {
      await ctx.db.insert("phoneSignInPauses", { userId: sponsor, pausedAt: Date.now() } as never);
    });
    expect(await resolves(w.t, answer.accessToken as string)).toBeNull();
  });

  test("a grant held by anyone but the chat's sponsor resolves to nothing", async () => {
    const w = await world();
    const answer = await turn(w.t, ADA, [ADA, BO, GUEST, LINE]);
    const sponsor = (await chatRow(w.t))!.sponsorId!;
    const other = sponsor === w.ada ? w.bo : w.ada;
    await w.t.run(async (ctx) => {
      const row = (await ctx.db.query("oauthGrants").collect()).find((entry) => entry.texGroup !== undefined);
      await ctx.db.patch(row!._id, { userId: other });
    });
    expect(await resolves(w.t, answer.accessToken as string)).toBeNull();
  });

  test("the sponsor is set once: a later tagger does not take over the grant", async () => {
    const w = await world();
    await turn(w.t, ADA, [ADA, BO, GUEST, LINE]);
    const first = (await chatRow(w.t))!.sponsorId;
    await turn(w.t, BO, [ADA, BO, GUEST, LINE]);
    expect((await chatRow(w.t))!.sponsorId).toBe(first);
  });
});

describe("a chat whose sponsor's account is gone", () => {
  test("is answered again, sponsored by the first one here who can pay", async () => {
    // Staging, 2026-12-02: a group's sponsorId named a deleted account, so no grant could be minted and every turn
    // fell back to "not everyone here shares a workspace", whatever was asked.
    const w = await world();
    await turn(w.t, ADA, [ADA, BO, GUEST, LINE]);
    const gone = await createUser(w.t, "gone@example.invalid");
    await w.t.run(async (ctx) => {
      const chat = (await ctx.db.query("textGroups").collect())[0]!;
      await ctx.db.patch(chat._id, { sponsorId: gone });
      await ctx.db.delete(gone);
    });
    const answer = await turn(w.t, BO, [ADA, BO, GUEST, LINE]);
    expect(answer).toMatchObject({ status: "ready", minted: true });
    expect((await chatRow(w.t))!.sponsorId).toBe(w.bo);
    expect(await resolves(w.t, answer.accessToken as string)).not.toBeNull();
  });
});

describe("a chat's live sponsor is not re-pointed by a later turn", () => {
  /*
    The other half of the rule #178 narrowed. "The sponsor brought Tex in and pays: set once" is stated at the
    derivation, and after #178 the write patches whenever the derived sponsor differs rather than only when the row
    has none — so the invariant now rests on the derivation preferring the kept sponsor, two hundred lines away.
    This holds the behaviour itself: who pays for a chat, and whose grant reaches its sealed home, must not move
    because somebody else in the chat texted.

    Sabotage: derive the sponsor as `firstWhoCanPay(...) ?? kept` instead of `kept ?? firstWhoCanPay(...)` → this
    test fails on the second assertion with Bo's id, and nothing else in the suite reddens.
  */
  test("another member who can pay takes over nothing", async () => {
    const w = await world();
    await turn(w.t, ADA, [ADA, BO, GUEST, LINE]);
    expect((await chatRow(w.t))!.sponsorId).toBe(w.ada);
    const answer = await turn(w.t, BO, [ADA, BO, GUEST, LINE]);
    expect(answer).toMatchObject({ status: "ready" });
    expect((await chatRow(w.t))!.sponsorId).toBe(w.ada);
  });
});

describe("usage is recorded against the person who tagged Tex", () => {
  test("a guest tagger is recorded by number, and an account holder as themselves", async () => {
    const w = await world();
    await turn(w.t, GUEST, [ADA, BO, GUEST, LINE]);
    const guest = await grantOf(w.t);
    expect(usageWho(guest!)).toBe(`phone:${GUEST}`);
    await turn(w.t, BO, [ADA, BO, GUEST, LINE]);
    const bo = await grantOf(w.t);
    expect(usageWho(bo!)).toBe(`user:${w.bo}`);
  });

  test("a grant with no texGroup marks is never recorded as a guest", () => {
    expect(usageWho({ userId: "u1" as Id<"users"> })).toMatch(/^user:/);
  });
});

describe("a vault link asked for from a chat that reads only its home", () => {
  test("is refused for every workspace its session names, so the gateway never tells Tex to try again", async () => {
    vi.stubEnv("APP_ORIGIN", "https://app.example.invalid");
    const w = await world();
    const ask = async (participants: string[]) => {
      const answer = await turn(w.t, ADA, participants);
      const session = await resolves(w.t, answer.accessToken as string);
      return await Promise.all(session!.workspaces.map(async (row) => {
        const response = await gatewayPost(w.t, "/gateway/vault/request", { accessToken: answer.accessToken, expectedWorkspaceId: row.workspaceId, kind: "add", type: "card" });
        const { homeOnly, askerOwn } = row as { homeOnly?: true; askerOwn?: true };
        return { never: homeOnly === true || askerOwn === true, made: ((await response.json()) as { url: string | null }).url !== null };
      }));
    };
    const home = await ask([ADA, BO, GUEST, LINE]);
    expect(home.some((row) => row.never)).toBe(true);
    for (const row of home) if (row.never) expect(row.made).toBe(false);
    // The same ask, from a chat that reaches a shared workspace its asker edits, does get one.
    const band = await createWorkspace(w.t, w.bo, "band", { kind: "shared" });
    await addMember(w.t, band, w.ada, "editor");
    expect((await ask([ADA, BO, LINE])).some((row) => !row.never && row.made)).toBe(true);
  });
});

describe("who the usage counts as texting in the chat (`lib/groupTexter.ts`; Dev2, 2026-12-31)", () => {
  /** One finished turn on the token Tex's Worker was handed, reported as the gateway reports it. */
  const report = async (t: T, answer: Record<string, unknown>, kind: "group" | "job" | "routine" = "group") =>
    expect(await t.mutation(internal.functions.agentTurns.recordAgentTurn, { hashedAccessToken: await hashToken(String(answer.accessToken)), expectedWorkspaceId: null, provider: "builtin", model: "fake-model", outcome: "answered", ms: 1, modelMs: 1, toolMs: 0, rounds: 1, inputTokens: 1, outputTokens: 1, kind, trace: [] })).toBe(true);
  /** Who the export and the Active people page say texted: always the same people. */
  const texted = async (t: T) => {
    const out = await t.query(internal.functions.usagePeople.exportRows, { since: Date.now() - 86_400_000 });
    const page = await t.query(internal.functions.consolePeopleActivity.activityRows, { active: { window: 7, writers: [] } });
    const people = [...new Set(out.groupTexts.map((row: { userId: string }) => row.userId))].sort();
    expect((page.active?.people ?? []).map((row: { userId: string }) => row.userId).sort()).toEqual(people);
    expect(out.texts).toEqual([]);
    expect(out.groupTexts.every((row: object) => Object.keys(row).sort().join() === "at,userId")).toBe(true);
    return people;
  };
  const people = [ADA, BO, GUEST, LINE];

  test("an account holder's own text counts for them, and nobody else in the chat", async () => {
    const w = await world();
    await report(w.t, await turn(w.t, ADA, people)); // the first to tag Tex, so the chat's sponsor from here on
    expect(await texted(w.t)).toEqual([w.ada]);
    await report(w.t, await turn(w.t, BO, people));
    expect(await texted(w.t)).toEqual([w.ada, w.bo].sort());
  });

  test("a guest's text, a check-in, a routine, a job and a job's report count for nobody", async () => {
    const w = await world();
    await turn(w.t, ADA, people);
    await report(w.t, await turn(w.t, GUEST, people));
    await report(w.t, await turn(w.t, ADA, people, { routine: true }));
    await report(w.t, await turn(w.t, ADA, people, { routine: true }), "routine");
    // Tex's Worker marks a job's report `asked`: it runs on Ada's own grant, as a group turn.
    await report(w.t, await turn(w.t, ADA, people, { routine: true, asked: true }));
    await report(w.t, await turn(w.t, ADA, people), "job");
    expect(await texted(w.t)).toEqual([]);
  });

  test("a text still counts when the job it started minted on the same grant before its turn ended", async () => {
    const w = await world();
    const text = await turn(w.t, ADA, people);
    const job = await turn(w.t, ADA, people);
    await turn(w.t, ADA, people, { routine: true, asked: true });
    await report(w.t, text);
    await report(w.t, job, "job");
    expect(await texted(w.t)).toEqual([w.ada]);
  });

  test("an account deleted since is in neither", async () => {
    const w = await world();
    await report(w.t, await turn(w.t, ADA, people));
    await w.t.run(async (ctx) => await ctx.db.delete(w.ada));
    expect(await texted(w.t)).toEqual([]);
  });
});
