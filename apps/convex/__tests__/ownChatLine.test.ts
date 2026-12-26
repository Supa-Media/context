import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { asUser, createUser, createWorkspace } from "./fixtures.helpers";
import { migrate, pinnedWorld, type PinnedWorld } from "./pinnedReaders.helpers";
import { ownChatLineOn } from "../functions/lib/ownChatLine";

/**
 * WHO MAY BE TOLD THEY CAN TEXT TEX ON THEIR OWN (`docs/decisions/texting-assistant/own-chat-line.md`).
 *
 * The control plane answers one yes or no with a group turn, and keeps nothing. The switch itself is off; these tests
 * turn it on for chosen sponsors.
 *
 * ## Sabotage record (run by hand; each must fail a test here)
 *
 *   `ownChatLineOn` returning true                    -> "the switch ships off" fails
 *   the `senderUser === null` condition dropped       -> "someone with an account" fails
 *   the `routine` condition dropped                   -> "a turn no text started" fails
 *   the switch asked of `chat.sponsorId`              -> "a guest's first ever turn" fails
 *   the yes answered on a turn that mints nothing     -> "a turn that mints nothing" fails
 */

const { sponsorsOn, askedOf } = vi.hoisted(() => ({ sponsorsOn: new Set<string>(), askedOf: [] as string[] }));
vi.mock("../functions/lib/ownChatLine", () => ({
  ownChatLineOn: async (_ctx: unknown, sponsor: string) => {
    askedOf.push(sponsor);
    return sponsorsOn.has(sponsor);
  },
}));

vi.setConfig({ testTimeout: 60_000 });

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "8F2C3D1A-A5B7-4E9F-8C1D-2A3B4C5D6E7F";
const ADA = "+15555550100";
const BO = "+15555550111";
/** Two numbers in the chat with no account. */
const GUEST = "+15555550133";
const SECOND_GUEST = "+15555550144";
const EVERYONE = [ADA, BO, GUEST, SECOND_GUEST, LINE];

type T = PinnedWorld["t"];

beforeEach(() => {
  sponsorsOn.clear();
  askedOf.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` }, body: JSON.stringify(body) });
  return JSON.parse(await response.text()) as Record<string, unknown>;
}

async function texter(t: T, name: string, phone: string): Promise<Id<"users">> {
  const userId = await createUser(t, `${name}@example.invalid`);
  await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  expect((await agentPost(t, "/agent-texts/link", { phone, code })).status).toBe("linked");
  return userId;
}

async function turn(t: T, sender: string, extra: Record<string, unknown> = {}) {
  return await agentPost(t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender, participants: EVERYONE, mint: true, ...extra });
}

async function world() {
  const w = await pinnedWorld();
  await migrate(w);
  return { ...w, ada: await texter(w.t, "ada", ADA), bo: await texter(w.t, "bo", BO) };
}

describe("the yes a group turn answers for its sender", () => {
  test("the switch ships off, for everyone", async () => {
    const real = await vi.importActual<{ ownChatLineOn: typeof ownChatLineOn }>("../functions/lib/ownChatLine");
    expect(await real.ownChatLineOn(null as never, "any" as Id<"users">)).toBe(false);
  });

  test("a guest's first ever turn, before the chat has a sponsor saved, is a yes for the sponsor worked out for it", async () => {
    const w = await world();
    sponsorsOn.add(w.ada);
    const answer = await turn(w.t, GUEST);
    expect(answer).toMatchObject({ status: "ready", slug: "context-lc", minted: true, ownChatLine: true });
    expect(askedOf).toEqual([w.ada]);
  });

  test("with the switch off, or on for somebody who is not the sponsor, the answer says nothing of it", async () => {
    const w = await world();
    expect(await turn(w.t, GUEST)).not.toHaveProperty("ownChatLine");
    sponsorsOn.add(w.bo);
    expect(await turn(w.t, GUEST)).not.toHaveProperty("ownChatLine");
  });

  test("someone with an account never gets it", async () => {
    const w = await world();
    sponsorsOn.add(w.ada).add(w.bo);
    const answer = await turn(w.t, ADA);
    expect(answer).toMatchObject({ status: "ready", minted: true });
    expect(answer).not.toHaveProperty("ownChatLine");
  });

  test("a turn no text started never gets it: a routine, or a job the guest asked for reporting", async () => {
    const w = await world();
    sponsorsOn.add(w.ada);
    for (const extra of [{ routine: true }, { routine: true, asked: true }]) {
      const answer = await turn(w.t, GUEST, extra);
      expect(answer).toMatchObject({ status: "ready", minted: true });
      expect(answer).not.toHaveProperty("ownChatLine");
    }
  });

  test("a turn that mints nothing never gets it", async () => {
    const w = await world();
    sponsorsOn.add(w.ada);
    const answer = await turn(w.t, GUEST, { mint: false });
    expect(answer).toMatchObject({ status: "ready", minted: false });
    expect(answer).not.toHaveProperty("ownChatLine");
  });

  test("the yes carries no number and stores nothing: the chat's row and grants are the same with it on or off", async () => {
    const stored = async (on: boolean) => {
      const w = await world();
      if (on) sponsorsOn.add(w.ada);
      const answer = await turn(w.t, GUEST);
      expect(answer.ownChatLine).toBe(on ? true : undefined);
      sponsorsOn.clear();
      return await w.t.run(async (ctx) => ({
        chat: Object.keys((await ctx.db.query("textGroups").collect())[0]!).sort(),
        grants: (await ctx.db.query("oauthGrants").collect()).filter((row) => row.texGroup !== undefined).map((row) => [Object.keys(row).sort(), Object.keys(row.texGroup!).sort()]),
      }));
    };
    expect(await stored(true)).toEqual(await stored(false));
  });
});
