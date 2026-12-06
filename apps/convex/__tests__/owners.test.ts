/**
 * OWNERS — the search behind a folder page's owner picker.
 *
 * An owner is a member of the workspace, an agent the workspace lists, or
 * "any agent". The picker asks the server as somebody types, so the properties
 * proved here are the ones a roster sent to the client would not have needed:
 *
 *  - it answers only a member, with the same refusal a missing workspace gets;
 *  - it only ever names people in *this* workspace;
 *  - it returns the few best matches, not the membership, however large;
 *  - agents are the workspace's own written list, never its connected
 *    clients, so nobody learns a colleague's tooling from it.
 */

import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { MAX_OWNER_SCAN } from "../functions/owners";
import { matchTier, preferWeight, rankMembers, resolveOwnerWords } from "../functions/lib/owners/rank";
import {
  addMember,
  asUser,
  captureError,
  createUser,
  createWorkspace,
  errorCode,
  seedGrant,
  setupTest,
} from "./fixtures.helpers";

type T = ReturnType<typeof setupTest>;

async function person(t: T, email: string, name?: string): Promise<Id<"users">> {
  const id = await createUser(t, email);
  if (name !== undefined) await t.run((ctx) => ctx.db.patch(id, { name }));
  return id;
}

async function client(t: T, clientId: string, clientName: string, softwareId?: string): Promise<void> {
  await t.run((ctx) =>
    ctx.db.insert("oauthClients", {
      clientId,
      clientName,
      redirectUris: ["https://client.example.invalid/callback"],
      hashedClientSecret: null,
      ...(softwareId === undefined ? {} : { softwareId }),
      createdAt: Date.now(),
    }),
  );
}

async function team() {
  const t = setupTest();
  const owner = await person(t, "nora@example.invalid", "Nora Okafor");
  const editor = await person(t, "tess@example.invalid", "Tess");
  const john = await person(t, "john@example.invalid", "John Adé");
  const outsider = await person(t, "mallory@example.invalid", "Mallory Teller");
  const workspaceId = await createWorkspace(t, owner, "team-context", { kind: "shared", displayName: "Team" });
  await addMember(t, workspaceId, editor, "editor", owner);
  await addMember(t, workspaceId, john, "member", owner);
  const other = await createWorkspace(t, outsider, "mallory-context");
  return { t, owner, editor, john, outsider, workspaceId, other };
}

const search = (t: T, userId: Id<"users">, workspaceId: Id<"workspaces">, query: string, prefer?: string[], limit?: number) =>
  asUser(t, userId).query(api.functions.owners.searchOwners, {
    workspaceId,
    query,
    ...(prefer === undefined ? {} : { prefer }),
    ...(limit === undefined ? {} : { limit }),
  });

describe("who is offered", () => {
  test("members only, matched on name or address, best match first", async () => {
    const { t, editor, workspaceId } = await team();
    const found = await search(t, editor, workspaceId, "te");
    // Mallory Teller matches "te" too, and is in another workspace.
    expect(found.people.map((p) => p.value)).toEqual(["Tess"]);
    expect((await search(t, editor, workspaceId, "john@")).people.map((p) => p.value)).toEqual(["John Adé"]);
    expect((await search(t, editor, workspaceId, "ade")).people.map((p) => p.value)).toEqual(["John Adé"]);
    expect((await search(t, editor, workspaceId, "zzz")).people).toEqual([]);
  });

  test("with nothing typed: the folder's own owners, then you, then a to z", async () => {
    const { t, editor, workspaceId } = await team();
    const plain = await search(t, editor, workspaceId, "");
    expect(plain.people.map((p) => p.value)).toEqual(["Tess", "John Adé", "Nora Okafor"]);
    expect(plain.people[0].isMe).toBe(true);
    // A folder that says "Nora" by hand offers the member of that first name first.
    const preferred = await search(t, editor, workspaceId, "", ["Nora"]);
    expect(preferred.people.map((p) => p.value)).toEqual(["Nora Okafor", "Tess", "John Adé"]);
  });

  test("a non-member gets the refusal a missing workspace gets", async () => {
    const { t, outsider, workspaceId } = await team();
    const error = await captureError(() => search(t, outsider, workspaceId, ""));
    expect(errorCode(error)).toBe("WORKSPACE_NOT_FOUND");
  });

  test("a large workspace sends back the few best, never the roster", async () => {
    const { t, owner, workspaceId } = await team();
    for (let i = 0; i < 120; i += 1) {
      const id = await person(t, `p${i}@example.invalid`, `Person ${String(i).padStart(3, "0")}`);
      await addMember(t, workspaceId, id, "member", owner);
    }
    const found = await search(t, owner, workspaceId, "person 11");
    expect(found.people.map((p) => p.value)).toEqual(["Person 110", "Person 111", "Person 112", "Person 113", "Person 114", "Person 115", "Person 116", "Person 117"]);
    expect((await search(t, owner, workspaceId, "", [], 500)).people).toHaveLength(20);
    expect(found.truncated).toBe(false);
    expect(MAX_OWNER_SCAN).toBeGreaterThanOrEqual(1000);
  });
});

describe("handles, never addresses", () => {
  /** Nora claims a handle; Tess has one as the slug of a personal workspace; John has none. */
  async function handled() {
    const found = await team();
    const { t, owner, editor } = found;
    await t.run((ctx) =>
      ctx.db.insert("names", { name: "nora", kind: "user", userId: owner, claimedBy: owner, claimedAt: Date.now() }),
    );
    await createWorkspace(t, editor, "tess");
    return found;
  }

  test("a member with a handle is offered as @handle with their name beside it, and no address leaves", async () => {
    const { t, editor, workspaceId } = await handled();
    const found = await search(t, editor, workspaceId, "");
    expect(found.people).toEqual([
      { value: "@tess", isMe: true },
      { value: "@nora", name: "Nora Okafor", isMe: false },
      { value: "John Adé", isMe: false },
    ]);
    expect(JSON.stringify(found)).not.toContain("example.invalid");
  });

  test("a handle, a name or an address finds them; the address is still never sent", async () => {
    const { t, editor, workspaceId } = await handled();
    for (const typed of ["@no", "nor", "Nora Oka", "nora@exa"]) {
      const found = await search(t, editor, workspaceId, typed);
      expect(found.people.map((p) => p.value)).toEqual(["@nora"]);
      expect(JSON.stringify(found)).not.toContain("example.invalid");
    }
  });

  test("an owner line written before handles resolves to the member it names", async () => {
    const { t, john, workspaceId } = await handled();
    const resolved = await asUser(t, john).query(api.functions.owners.resolveOwners, {
      workspaceId,
      words: ["nora@example.invalid", "Tess", "@nora", "John Adé", "Mallory Teller", "mallory@example.invalid", "nobody"],
    });
    // Already a handle, no handle to give, or not a member: left as written.
    expect(resolved).toEqual([
      { word: "nora@example.invalid", value: "@nora" },
      { word: "Tess", value: "@tess" },
    ]);
  });

  test("resolving is a member's question, refused to anybody else as a missing workspace", async () => {
    const { t, outsider, workspaceId } = await handled();
    const error = await captureError(() =>
      asUser(t, outsider).query(api.functions.owners.resolveOwners, { workspaceId, words: ["nora@example.invalid"] }),
    );
    expect(errorCode(error)).toBe("WORKSPACE_NOT_FOUND");
  });

  test("a name two members share names nobody", () => {
    const twins = [
      { value: "@a", name: "Sam", handle: "a", isMe: false },
      { value: "@b", name: "Sam", handle: "b", isMe: false },
    ];
    expect(resolveOwnerWords(twins, ["Sam", "@A"])).toEqual([{ word: "@A", value: "@a" }]);
  });
});

describe("which agents are offered", () => {
  // The starting list is empty: the app offers the workspace's bots in its place, never a model's name (Seyi,
  // 2026-12-03). Sabotage: Claude and Codex back in DEFAULT_AGENTS fails this.
  test("the starting list, never the clients connected to the workspace", async () => {
    const { t, owner, workspaceId } = await team();
    // A connected client — Claude or the Sentry incident inbox alike — is not an owner anybody picks.
    await client(t, "c-sentry", "Context Sentry incident inbox");
    await client(t, "c-cursor", "Cursor");
    await seedGrant(t, workspaceId, owner, "c-sentry", "a".repeat(64));
    await seedGrant(t, workspaceId, owner, "c-cursor", "b".repeat(64));
    expect((await search(t, owner, workspaceId, "")).agents).toEqual([]);
    expect((await search(t, owner, workspaceId, "cla")).agents).toEqual([]);
    expect((await search(t, owner, workspaceId, "sentry")).agents).toEqual([]);
    expect((await search(t, owner, workspaceId, "cursor")).agents).toEqual([]);
  });

  test("a suggestion chooses among the folder's agents, each as one line", async () => {
    const { t, owner, workspaceId } = await team();
    const candidates = (agents?: string[]) =>
      t.query(internal.functions.owners.ownerCandidates, {
        workspaceId,
        userId: owner,
        prefer: [],
        ...(agents === undefined ? {} : { agents }),
      });
    expect((await candidates()).agents).toEqual([]);
    expect((await candidates(["Claude", "Cursor", "cursor", " ", "Evil\nstatus: done\u0000 Agent"])).agents).toEqual([
      "Claude",
      "Cursor",
      "Evil status: done Agent",
    ]);
  });
});

describe("ranking", () => {
  const me = { value: "Tèsś Ade", name: "Tèsś Ade", email: "s@example.invalid", isMe: true };
  test("case and accents are ignored", () => {
    expect(matchTier(me, "tess")).toBe(5);
    expect(matchTier(me, "ade")).toBe(4);
    expect(matchTier(me, "s@ex")).toBe(3);
  });
  test("a first name in the folder points at the member", () => {
    expect(preferWeight(me, ["Bola", "tess"])).toBe(1);
    expect(preferWeight(me, ["Tèsś Ade"])).toBe(1);
    expect(preferWeight(me, ["Ade"])).toBe(0);
  });
  test("limit is honoured", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ value: `P${i}`, name: `P${i}`, isMe: false }));
    expect(rankMembers(many, "", [], 5)).toHaveLength(5);
  });
});
