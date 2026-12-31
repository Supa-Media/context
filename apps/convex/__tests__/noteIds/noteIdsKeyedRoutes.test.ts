/**
 * The gateway's note-id routes (`functions/lib/noteIds/http.ts`):
 * `lookup` answering `keyed` and `notes`, `wrote` with `keyed: true`, and
 * `adopt` and `removed`.
 *
 * What is proved:
 *  - `lookup` answers `notes` for every path named, a path the reader may not
 *    see included (a form's answers note must resolve for the member who wrote
 *    it), and `keyed` is always true;
 *  - a member (any role) with a write grant may adopt, retire and record a keyed
 *    write; an outsider, a read-only grant and a reader of another workspace
 *    get `{ served: false }` for each, and nothing changes;
 *  - a `wrote` without `keyed` is a 400;
 *  - a malformed keyed body (no time, a size that is not a number, an overlong
 *    path) is a 400 before anything is read.
 *
 * Sabotage (temporary local edits, reverted):
 *  - answering `notes` through `canSee`: the hidden-note case fails;
 *  - requiring owner or editor for keyed writes: the member cases fail;
 *  - dropping the `at` check in `wrote`: the missing-time case fails.
 */

import { describe, expect, test } from "vitest";
import { idKeyFor } from "../../functions/lib/nodes/noteIds";
import { gatewayPost } from "../fixtures.helpers";
import { bodyOf, seedConnectedClient, token } from "../controlPlane/fixtures.helpers";
import {
  EDITOR,
  MEMBER,
  NOTE_IDS,
  OUTSIDER,
  OWNER,
  PLAN,
  SECRET,
  fixture,
  patchRow,
  rowOf,
  seedCopies,
  type Fixture,
} from "./noteIdsGateway.helpers";

const LOOKUP = "/gateway/note-ids/lookup";
const WROTE = "/gateway/note-ids/wrote";
const ADOPT = "/gateway/note-ids/adopt";
const REMOVED = "/gateway/note-ids/removed";

const NEW = "1-projects/new.md";
const NEW_ID = "0190c0de-0000-7000-8000-00000000b001";
const READER = token("ids_member_reader");

/** A read-only grant for the member of `ws`: it may read, and may not write. */
async function readOnlyMember(f: Fixture) {
  const memberId = await f.t.run(async (ctx) => {
    const users = await ctx.db.query("users").collect();
    return users.find((user) => user.email === "ids-member@example.test")!._id;
  });
  await seedConnectedClient(f.t, { workspaceId: f.ws, userId: memberId, clientId: "mcp_client_note_ids", accessToken: READER, scopes: ["context:read"] });
}

function adoptOf(accessToken: string, f: Fixture, path: string, noteId: string, extra: Record<string, unknown> = {}) {
  return {
    accessToken,
    workspaceId: f.ws,
    path,
    noteId,
    key: idKeyFor(noteId, path),
    etag: "k-new-1",
    at: 500,
    ...extra,
  };
}

async function post(f: Fixture, path: string, body: Record<string, unknown>) {
  return await gatewayPost(f.t, path, body);
}

describe("POST /gateway/note-ids/lookup: notes and keyed", () => {
  test("notes answers every path named, a hidden one included", async () => {
    const f = await fixture();
    await seedCopies(f);
    const body = await bodyOf(await post(f, LOOKUP, { accessToken: MEMBER, workspaceId: f.ws, paths: [SECRET, PLAN] }));
    expect(body.keyed).toBe(true);
    expect((body.notes as Record<string, unknown>)[SECRET]).toEqual({
      path: SECRET,
      state: "path",
    });
    expect(Object.keys(body.notes as object).sort()).toEqual([PLAN, SECRET].sort());
  });

  test("a new path's Tex home is named only to a reader who may see the path", async () => {
    const f = await fixture();
    // The private folder is this workspace's Tex folder, so a new note in it would be kept in the person's Tex object.
    await patchRow(f.t, f.ws, SECRET.slice(0, SECRET.lastIndexOf("/")), { role: "tex" });
    await f.t.run((ctx) => ctx.db.patch(f.ws, { kind: "personal" }));
    const path = `${SECRET.slice(0, SECRET.lastIndexOf("/"))}/new.md`;
    const homes = async (accessToken: string) => (await bodyOf(await post(f, LOOKUP, { accessToken, workspaceId: f.ws, paths: [path] }))).texHomes;
    expect(await homes(OWNER)).toEqual({ [path]: `person:${f.ws}` });
    expect(await homes(MEMBER)).toEqual({});
  });

  test("a grant of another workspace gets nothing", async () => {
    const f = await fixture();
    await seedCopies(f);
    expect(await bodyOf(await post(f, LOOKUP, { accessToken: OUTSIDER, workspaceId: f.ws, paths: [PLAN] }))).toEqual({ served: false });
  });
});

describe("POST /gateway/note-ids/adopt", () => {
  test("a member with a write grant adopts a new name: the row is keyed, and the answer says so", async () => {
    const f = await fixture();
    const answer = await bodyOf(await post(f, ADOPT, adoptOf(MEMBER, f, NEW, NEW_ID, { size: 4 })));
    expect(answer).toEqual({ ok: true, adopted: true, taken: null });
    expect(await rowOf(f.t, f.ws, NEW)).toMatchObject({ noteId: NEW_ID, storageKey: `notes/${NEW_ID}.md`, etag: "k-new-1", size: 4 });
  });

  test("a name a row holds is not adopted, and the holder is answered", async () => {
    const f = await fixture();
    await seedCopies(f);
    const answer = await bodyOf(await post(f, ADOPT, adoptOf(EDITOR, f, PLAN, NEW_ID)));
    expect(answer).toEqual({
      ok: true,
      adopted: false,
      taken: { path: PLAN, state: "path" },
    });
  });

  test("a read-only grant, another workspace's member and a stranger are refused, and nothing is created", async () => {
    const f = await fixture();
    await readOnlyMember(f);
    for (const accessToken of [READER, OUTSIDER, "cat_nobody"]) {
      expect(await bodyOf(await post(f, ADOPT, adoptOf(accessToken, f, NEW, NEW_ID)))).toEqual({ served: false });
    }
    expect(await rowOf(f.t, f.ws, NEW)).toBeNull();
  });

  test("a malformed body is a 400: no time, a size that is not a number, an overlong path", async () => {
    const f = await fixture();
    const { at: _at, ...noTime } = adoptOf(MEMBER, f, NEW, NEW_ID);
    expect((await post(f, ADOPT, noTime)).status).toBe(400);
    expect((await post(f, ADOPT, adoptOf(MEMBER, f, NEW, NEW_ID, { size: "4" }))).status).toBe(400);
    const long = `1-projects/${"x".repeat(2000)}.md`;
    expect((await post(f, ADOPT, adoptOf(MEMBER, f, long, NEW_ID))).status).toBe(400);
  });
});

describe("POST /gateway/note-ids/removed", () => {
  test("a member with a write grant retires a keyed note: the row is gone", async () => {
    const f = await fixture();
    await post(f, ADOPT, adoptOf(MEMBER, f, NEW, NEW_ID));
    const key = `notes/${NEW_ID}.md`;
    expect(await bodyOf(await post(f, REMOVED, { accessToken: EDITOR, workspaceId: f.ws, path: NEW, key, at: 600 }))).toEqual({
      ok: true,
      removed: true,
    });
    expect((await rowOf(f.t, f.ws, NEW))!.goneAt).toBe(600);
  });

  test("a key that is not the row's, a read-only grant and a stranger change nothing", async () => {
    const f = await fixture();
    await readOnlyMember(f);
    await post(f, ADOPT, adoptOf(MEMBER, f, NEW, NEW_ID));
    const key = `notes/${NEW_ID}.md`;
    expect(await bodyOf(await post(f, REMOVED, { accessToken: MEMBER, workspaceId: f.ws, path: NEW, key: `notes/${NOTE_IDS.plan}.md`, at: 600 }))).toEqual({
      ok: true,
      removed: false,
    });
    expect(await bodyOf(await post(f, REMOVED, { accessToken: READER, workspaceId: f.ws, path: NEW, key, at: 600 }))).toEqual({ served: false });
    expect(await bodyOf(await post(f, REMOVED, { accessToken: OUTSIDER, workspaceId: f.ws, path: NEW, key, at: 600 }))).toEqual({ served: false });
    expect((await rowOf(f.t, f.ws, NEW))!.goneAt).toBeUndefined();
  });

  test("a malformed body is a 400", async () => {
    const f = await fixture();
    expect((await post(f, REMOVED, { accessToken: MEMBER, workspaceId: f.ws, path: NEW, key: `notes/${NEW_ID}.md` })).status).toBe(400);
  });
});

describe("POST /gateway/note-ids/wrote with keyed: true", () => {
  test("a member records a keyed write: the key's new version, its size and the time", async () => {
    const f = await fixture();
    await post(f, ADOPT, adoptOf(MEMBER, f, NEW, NEW_ID));
    const body = { accessToken: MEMBER, workspaceId: f.ws, path: NEW, key: `notes/${NEW_ID}.md`, etag: "k-new-2", keyed: true, size: 11, at: 700 };
    expect(await bodyOf(await post(f, WROTE, body))).toEqual({ ok: true, recorded: true });
    expect(await rowOf(f.t, f.ws, NEW)).toMatchObject({ etag: "k-new-2", size: 11, observedAt: 700 });
  });

  test("a keyed write needs its time: without one it is a 400", async () => {
    const f = await fixture();
    const body = { accessToken: MEMBER, workspaceId: f.ws, path: PLAN, key: `notes/${NOTE_IDS.plan}.md`, etag: "k", keyed: true };
    expect((await post(f, WROTE, body)).status).toBe(400);
  });

  test("a read-only grant and a stranger record nothing for a keyed write", async () => {
    const f = await fixture();
    await readOnlyMember(f);
    await post(f, ADOPT, adoptOf(MEMBER, f, NEW, NEW_ID));
    const keyOf = { path: NEW, key: `notes/${NEW_ID}.md`, etag: "k-new-2", keyed: true, at: 700, workspaceId: f.ws };
    expect(await bodyOf(await post(f, WROTE, { ...keyOf, accessToken: READER }))).toEqual({ served: false });
    expect(await bodyOf(await post(f, WROTE, { ...keyOf, accessToken: OUTSIDER }))).toEqual({ served: false });
    expect((await rowOf(f.t, f.ws, NEW))!.etag).toBe("k-new-1");
  });
});

describe("POST /gateway/note-ids/wrote without keyed", () => {
  test("is a 400 and records nothing: every note is at its key", async () => {
    const f = await fixture();
    await post(f, ADOPT, adoptOf(MEMBER, f, NEW, NEW_ID));
    const body = { accessToken: EDITOR, workspaceId: f.ws, path: NEW, key: `notes/${NEW_ID}.md`, etag: "p-etag", at: 600 };
    expect((await post(f, WROTE, body)).status).toBe(400);
    expect((await rowOf(f.t, f.ws, NEW))!.etag).toBe("k-new-1");
  });
});
