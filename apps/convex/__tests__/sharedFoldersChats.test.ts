/**
 * COPY AND DUPLICATE IN A GROUP CHAT'S FOLDER, whose notes are kept in the chat's own object: the gateway's Tex door is
 * in front of real object storage, as in `chatNotesMove.test.ts`, so the copy is really written there. Every value is
 * fake.
 */
import { createRequire } from "node:module";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { handleTexStoreDoor } from "../../mcp/src/texStore/door.js";
import { texObjects } from "../../mcp/src/texStore/objects.js";
import { serveTexStore } from "../../mcp/src/texStore/wire.js";
import { ensureChatHome } from "../functions/lib/textGroupHome";
import { addMember, asUser, createUser, drainScheduled, errorCode, gatewayPost, TEST_GATEWAY_SECRET } from "./fixtures.helpers";
import { GUIDE, migrate, pinnedWorld, SECRET } from "./pinnedReaders.helpers";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const GATEWAY = "https://gateway.example.invalid";

vi.setConfig({ testTimeout: 120_000 });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...binds: unknown[]) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...(binds as never[]));
        return { toArray: () => all };
      }
      statement.run(...(binds as never[]));
      return { toArray: () => [] };
    },
  };
}

/** The pinned world with a chat of its owner and an editor, Bo; Cy is an editor who isn't in the chat. */
async function chatWorld() {
  const w = await pinnedWorld();
  await migrate(w);
  const bo = await createUser(w.t, "bo@example.invalid");
  const cy = await createUser(w.t, "cy@example.invalid");
  for (const who of [bo, cy]) await addMember(w.t, w.pinned, who, "editor", w.staff);
  const objects = new Map<string, ReturnType<typeof texObjects>>();
  const env = {
    GATEWAY_SECRET: TEST_GATEWAY_SECRET,
    TEX_STORE: {
      idFromName: (name: string) => name,
      get: (placed: string) => {
        const name = placed.replace(/^enam:/, "");
        if (!objects.has(name)) objects.set(name, texObjects(durableSql()));
        return { fetch: (request: Request) => serveTexStore(objects.get(name)!, request) };
      },
    },
  };
  const controlPlane = {
    async openTexStoreTicket(ticket: string) {
      const response = await gatewayPost(w.t, "/gateway/tex-store/open", { ticket });
      return ((await response.json()) as { opened: { workspaceId: string; owners: string[] } | null }).opened;
    },
  };
  vi.stubGlobal("fetch", async (input: URL | RequestInfo, init: RequestInit = {}): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input);
    return url.startsWith(GATEWAY) ? await handleTexStoreDoor(new Request(url, init), env, { controlPlane }) : await w.backend.fetchImpl(input, init);
  });
  await drainScheduled(w.t);
  vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);

  const people = [w.staff, bo];
  const homeFor = async (key: string, of: Id<"users">[]) => {
    const id = await w.t.run(async (ctx) => await ctx.db.insert("textGroups", { groupKey: key.repeat(64), workspaceId: w.pinned, boundBy: of[0]!, sponsorId: of[0]!, homeUsers: of, lastSeenAt: 1 }));
    const folder = await w.t.run(async (ctx) => await ensureChatHome(ctx as unknown as MutationCtx, (await ctx.db.get(id))!, of, of[0]!));
    if (folder === null) throw new Error("no home was made");
    return folder;
  };
  const home = await homeFor("a", people);
  const other = await homeFor("b", [w.staff]);
  const as = (who: Id<"users">) => asUser(w.t, who);
  await as(w.staff).action(api.functions.files.writeNote, { workspaceId: w.pinned, path: `${home}/plan.md`, text: "# Plan\n\nIn the chat.\n" });
  await drainScheduled(w.t);

  const copy = async (who: Id<"users">, from: string, to: string) => {
    const answer = await as(who).action(api.functions.files.copyEntry, { workspaceId: w.pinned, from, to }).then(() => "made", (error) => errorCode(error) ?? String(error));
    await drainScheduled(w.t);
    return answer;
  };
  const read = async (who: Id<"users">, path: string) =>
    await as(who).action(api.functions.files.readNote, { workspaceId: w.pinned, path }).then((note) => note.text, (error) => errorCode(error) ?? String(error));
  return { ...w, bo, cy, home, other, as, copy, read };
}

test("everyone in the chat copies and duplicates its notes there, the owner and a member alike", async () => {
  const w = await chatWorld();
  expect(await w.copy(w.staff, `${w.home}/plan.md`, `${w.home}/by-owner.md`)).toBe("made");
  expect(await w.copy(w.bo, `${w.home}/plan.md`, `${w.home}/by-bo.md`)).toBe("made");
  const duplicated = await w.as(w.bo).action(api.functions.files.duplicateEntry, { workspaceId: w.pinned, path: `${w.home}/plan.md` });
  await drainScheduled(w.t);
  for (const path of [`${w.home}/by-owner.md`, `${w.home}/by-bo.md`, duplicated.to]) {
    for (const who of [w.staff, w.bo]) expect(await w.read(who, path)).toContain("In the chat.");
    expect(await w.read(w.cy, path)).toBe("FILE_NOT_FOUND");
  }
});

test("a chat's note can't be copied out of its folder, and one copied in opens to the chat alone", async () => {
  const w = await chatWorld();
  // The chat's note would open to every owner, or to another chat.
  expect(await w.copy(w.staff, `${w.home}/plan.md`, "1-projects/b.md")).toBe("COPY_NOT_ALLOWED");
  expect(await w.copy(w.staff, `${w.home}/plan.md`, `${w.other}/c.md`)).toBe("COPY_NOT_ALLOWED");
  // What goes into the chat's folder opens to the chat, an owner's own note included.
  expect(await w.copy(w.bo, GUIDE, `${w.home}/d.md`)).toBe("made");
  expect(await w.copy(w.staff, SECRET, `${w.home}/e.md`)).toBe("made");
  expect(await w.read(w.bo, `${w.home}/e.md`)).not.toBe("FILE_NOT_FOUND");
  expect(await w.read(w.cy, `${w.home}/e.md`)).toBe("FILE_NOT_FOUND");
});

test("with the switch off a member can't copy there, and what needed refusing still is", async () => {
  const w = await chatWorld();
  await w.t.run(async (ctx) => await ctx.db.insert("featureFlags", { flagId: "files.copy-into-shared", mode: "off", updatedAt: 0, updatedBy: w.staff }));
  expect(await w.copy(w.bo, `${w.home}/plan.md`, `${w.home}/by-bo.md`)).toBe("FILE_NOT_FOUND");
  expect(await w.copy(w.staff, `${w.home}/plan.md`, "1-projects/a.md")).toBe("COPY_NOT_ALLOWED");
});

test("somebody who isn't in the chat is told it is not there", async () => {
  const w = await chatWorld();
  expect(await w.copy(w.cy, GUIDE, `${w.home}/a.md`)).toBe("FILE_NOT_FOUND");
  expect(await w.copy(w.cy, `${w.home}/plan.md`, "guides/b.md")).toBe("FILE_NOT_FOUND");
});
