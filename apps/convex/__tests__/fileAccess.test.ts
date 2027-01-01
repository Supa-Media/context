/**
 * What an action is told of who may read (`functions/lib/filesFns/fileAccess.ts`): the names Convex knows, with the ones
 * the workspace's object gives. The object itself, answering for real people, is in `exportAccess.test.ts`.
 *
 * Sabotage: let `rowNamesFromObject` throw and "away" fails; ask a pin reader's names as a member's and "a pin reader" fails.
 */
import { expect, test, vi } from "vitest";
import type { ActionCtx } from "../_generated/server";
import { fileAccessOf } from "../functions/lib/filesFns/fileAccess";
import { READS_AS_GUEST_NAME } from "../functions/lib/pinnedReaders";
import { consoleWorkspaceClient } from "../functions/lib/workspaceObjects/door";

vi.mock("../functions/lib/workspaceObjects/door", () => ({ consoleWorkspaceClient: vi.fn() }));

const args = { workspaceId: "ws" as never, actorUserId: "kola" as never, minimum: "member" as const };

async function asked(convexNames: string[], names: (userIds: string[]) => Promise<unknown>) {
  const ask = vi.fn(names);
  vi.mocked(consoleWorkspaceClient).mockReturnValue({ members: { names: ask } } as never);
  const ctx = { runQuery: async () => ({ role: "member", scope: "team", grantedNames: convexNames, actorName: null }) } as unknown as ActionCtx;
  return { access: await fileAccessOf(ctx, args), ask };
}

test("the object's names are added to Convex's, for the person asking and nobody else in the answer", async () => {
  const people = [{ userId: "bob", role: "member", names: ["@#bobs-note-01"] }, { userId: "kola", role: "member", names: ["@#kolas-note-01", "@#kolas-note-01!edit"] }];
  const { access, ask } = await asked(["leads", "kola"], async () => ({ people }));
  expect(ask).toHaveBeenCalledWith(["kola"]);
  expect(access).toEqual({ role: "member", scope: "team", grantedNames: ["leads", "kola", "#kolas-note-01", "#kolas-note-01!edit"], actorName: null });
});

test("an object that is away, or can't say, gives no name", async () => {
  expect((await asked(["leads"], async () => await Promise.reject(new Error("away")))).access.grantedNames).toEqual(["leads"]);
  expect((await asked(["leads"], async () => ({ people: [{ userId: "kola", role: "member" }] }))).access.grantedNames).toEqual(["leads"]);
  expect((await asked(["leads"], async () => ({ people: [{ userId: "kola", role: null }] }))).access.grantedNames).toEqual(["leads"]);
});

test("a pin reader is no member, and gets what the rows open to every account, or nothing while that isn't known", async () => {
  const pinReader = async (everyAccount: () => Promise<unknown>) => {
    const names = vi.fn();
    vi.mocked(consoleWorkspaceClient).mockReturnValue({ members: { names, everyAccount } } as never);
    const ctx = { runQuery: async () => ({ role: "member", scope: "team", grantedNames: [READS_AS_GUEST_NAME], actorName: null }) } as unknown as ActionCtx;
    const access = await fileAccessOf(ctx, args);
    expect(names).not.toHaveBeenCalled();
    return access.grantedNames;
  };
  expect(await pinReader(async () => ({ everyAccount: ["@#open-to-all-01"] }))).toEqual([READS_AS_GUEST_NAME, "#open-to-all-01"]);
  expect(await pinReader(async () => ({ everyAccount: null }))).toEqual([READS_AS_GUEST_NAME]);
  expect(await pinReader(async () => await Promise.reject(new Error("away")))).toEqual([READS_AS_GUEST_NAME]);
});
