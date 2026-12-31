/**
 * Links follow a move by the object's log of moves, through the real queue, control plane and object
 * (`lib/nodes/movedLinks.ts`, `lib/nodes/movedNames.ts`,
 * `docs/decisions/storage-and-credentials/moved-note-links.md`, SUPA-378). The object's own half is
 * `apps/mcp/test/moveLog.test.mjs`; random orders are `movedLinksOrders.helpers.ts`.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { asUser, drainScheduled } from "../fixtures.helpers";
import { BEHIND_MS, REPAIR_ATTEMPTS } from "../../functions/linkRepairs";
import { api, internal } from "../../_generated/api";
import { movedWorld } from "./movedLinks.helpers";
import { setFolder } from "../workspaceObjectWorld.helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const settle = async (w: Awaited<ReturnType<typeof movedWorld>>) => {
  await drainScheduled(w.t);
  expect(await w.queue()).toEqual([]);
};

/** Move the log's rows into the history of emptied rows and start the log past them, as `empty()` does. */
const emptyLog = (w: Awaited<ReturnType<typeof movedWorld>>, startedAt?: number) => {
  const seq = Number((w.raw.sql.exec("SELECT value FROM ws_move_state WHERE name = 'seq'").toArray()[0] as { value?: number } | undefined)?.value ?? 0);
  w.raw.sql.exec("CREATE TABLE IF NOT EXISTS ws_move_old (seq INTEGER PRIMARY KEY, src TEXT NOT NULL, dst TEXT, lost INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)");
  w.raw.sql.exec("INSERT OR IGNORE INTO ws_move_old (seq, src, dst, lost, at) SELECT seq, src, dst, lost, at FROM ws_move_log");
  w.raw.sql.exec("INSERT OR IGNORE INTO ws_move_old (seq, src, dst, lost, at) SELECT seq, src, dst, 1, at FROM ws_move_lost");
  w.raw.sql.exec("DELETE FROM ws_move_log");
  w.raw.sql.exec("DELETE FROM ws_move_lost");
  w.raw.sql.exec("INSERT INTO ws_move_state (name, value) VALUES ('base', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", seq);
  w.raw.sql.exec("INSERT INTO ws_move_state (name, value) VALUES ('settled', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", seq);
  if (startedAt !== undefined) w.raw.sql.exec("INSERT INTO ws_move_state (name, value) VALUES ('startedAt', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", startedAt);
};

describe("links follow a move by the log", () => {
  test("a moved note's own relative links are followed, and so are the links to it", async () => {
    const w = await movedWorld({
      "projects/a/plan.md": "See [b](./brief.md) and [[../b/other]].\n",
      "projects/a/brief.md": "Back to [plan](./plan.md).\n",
      "projects/b/other.md": "And [[projects/a/plan]].\n",
      "projects/c/about.md": "C\n",
    });
    const [plan, brief, other] = [w.idAt("projects/a/plan.md"), w.idAt("projects/a/brief.md"), w.idAt("projects/b/other.md")];
    await w.move("projects/a/plan.md", "projects/c/plan.md");
    await settle(w);
    expect(w.opens("projects/c/plan.md")).toEqual([brief, other]);
    expect(w.opens("projects/a/brief.md")).toEqual([plan]);
    expect(w.opens("projects/b/other.md")).toEqual([plan]);
    // Nothing waits, so the log is empty again.
    expect(w.stats()).toMatchObject({ rows: 0, leftAlone: 0 });
  });

  test("the target first, then the note that links to it", async () => {
    const w = await movedWorld({ "projects/a/plan.md": "[b](./brief.md)\n", "projects/a/brief.md": "B\n", "projects/c/about.md": "C\n" });
    const brief = w.idAt("projects/a/brief.md");
    await w.move("projects/a/brief.md", "projects/c/brief.md");
    await w.move("projects/a/plan.md", "projects/c/plan.md");
    await settle(w);
    expect(w.opens("projects/c/plan.md")).toEqual([brief]);
  });

  test("a note moved away and back, with about.md in both folders", async () => {
    const w = await movedWorld({ "projects/a/x.md": "[about](./about.md)\n", "projects/a/about.md": "A\n", "projects/b/about.md": "B\n" });
    const about = w.idAt("projects/a/about.md");
    await w.move("projects/a/x.md", "projects/b/x.md");
    await w.move("projects/b/x.md", "projects/a/x.md");
    await settle(w);
    expect(w.opens("projects/a/x.md")).toEqual([about]);
  });

  test("a folder moved away and back keeps the links between its notes", async () => {
    const w = await movedWorld({ "projects/a/x.md": "[y](./y.md)\n", "projects/a/y.md": "[x](./x.md)\n", "projects/b/about.md": "B\n" });
    const [x, y] = [w.idAt("projects/a/x.md"), w.idAt("projects/a/y.md")];
    await w.move("projects/a", "projects/b/a");
    await w.move("projects/b/a", "projects/a");
    await settle(w);
    expect(w.opens("projects/a/x.md")).toEqual([y]);
    expect(w.opens("projects/a/y.md")).toEqual([x]);
  });

  test("a note edited, then moved again while its first repair waits", async () => {
    const w = await movedWorld({ "projects/a/x.md": "[about](./about.md)\n", "projects/a/about.md": "A\n", "projects/b/about.md": "B\n", "projects/c/about.md": "C\n" });
    const [a, b] = [w.idAt("projects/a/about.md"), w.idAt("projects/b/about.md")];
    w.fail("ws.links.waiting");
    await w.move("projects/a/x.md", "projects/b/x.md");
    await w.save("projects/b/x.md", "[about](./about.md)\n\n[here](././about.md)\n");
    await w.move("projects/b/x.md", "projects/c/x.md");
    await drainScheduled(w.t);
    expect(await w.queue()).not.toEqual([]);
    w.fail();
    await w.repair();
    await settle(w);
    expect(w.opens("projects/c/x.md")).toEqual([a, b]);
  });

  test("a move while the repair works is followed by the next page", async () => {
    const w = await movedWorld({ "projects/a/x.md": "[y](./y.md)\n", "projects/a/y.md": "Y\n", "projects/b/about.md": "B\n", "projects/c/about.md": "C\n" });
    const y = w.idAt("projects/a/y.md");
    let once = false;
    w.onCall(async (op) => {
      if (op !== "ws.links.save" || once) return;
      once = true;
      await w.move("projects/a/y.md", "projects/c/y.md");
    });
    await w.move("projects/a/x.md", "projects/b/x.md");
    await settle(w);
    expect(once).toBe(true);
    expect(w.opens("projects/b/x.md")).toEqual([y]);
  });

  test("a move the mirror has not taken uses up no attempt", async () => {
    const w = await movedWorld({ "projects/a/x.md": "[y](./y.md)\n", "projects/a/y.md": "Y\n", "projects/b/about.md": "B\n" });
    w.onCall(async (op) => {
      if (op !== "ws.links.waiting") return;
      w.onCall(async () => {});
      await w.move("projects/a/y.md", "projects/b/y.md", { mirrored: false });
    });
    await w.move("projects/a/x.md", "projects/b/x.md");
    await drainScheduled(w.t);
    expect(await w.queue()).toMatchObject([{ attempts: 0, error: "OBJECT_BEHIND" }]);
    // And it is asked for again by itself, soon.
    const later = await w.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.state.kind === "pending" && job.name.includes("linkRepairs")));
    expect(later).toHaveLength(1);
    expect(later[0]!.scheduledTime - Date.now()).toBeLessThanOrEqual(BEHIND_MS);
    const y = w.idAt("projects/b/y.md");
    await w.mirror();
    await w.repair();
    await settle(w);
    expect(w.opens("projects/b/x.md")).toEqual([y]);
  }, 60_000);

  test("an entry stays while a note it could not save still waits", async () => {
    const w = await movedWorld({ "projects/a/x.md": "[y](./y.md)\n", "projects/a/y.md": "Y\n", "projects/b/about.md": "B\n" });
    const y = w.idAt("projects/a/y.md");
    w.fail("ws.links.save");
    await w.move("projects/a/x.md", "projects/b/x.md");
    await drainScheduled(w.t);
    expect(await w.queue()).toHaveLength(1);
    w.fail();
    await w.repair();
    await settle(w);
    expect(w.opens("projects/b/x.md")).toEqual([y]);
  });

  test("an entry is told which of its files a later one moves on", async () => {
    const w = await movedWorld({ "projects/a/x.md": "X\n", "projects/a/y.md": "Y\n", "projects/b/about.md": "B\n", "projects/c/about.md": "C\n" });
    w.fail("ws.links.waiting");
    await w.move("projects/a/x.md", "projects/b/x.md");
    await w.move("projects/a/y.md", "projects/b/y.md");
    await w.move("projects/b/x.md", "projects/c/x.md");
    await drainScheduled(w.t);
    const claimed = [];
    for (;;) {
      const entry = await w.t.mutation(internal.functions.linkRepairs.claim, { workspaceId: w.workspaceId, now: Date.now() });
      if (entry === null) break;
      claimed.push([entry.pairs.map(({ to }) => to), entry.movedOn]);
      await w.t.run(async (ctx) => await ctx.db.delete(entry.id));
    }
    expect(claimed).toEqual([[["projects/b/x.md"], ["projects/b/x.md"]], [["projects/b/y.md"], undefined], [["projects/c/x.md"], undefined]]);
  });

  test("a repair dropped after its tries leaves what waited alone, and nothing else", async () => {
    const w = await movedWorld({ "projects/a/x.md": "[about](./about.md)\n", "projects/a/about.md": "A\n", "projects/b/about.md": "B\n" });
    w.fail("ws.links.waiting");
    await w.move("projects/a/x.md", "projects/b/x.md");
    await drainScheduled(w.t);
    for (let attempt = 1; attempt <= REPAIR_ATTEMPTS; attempt += 1) await w.repair();
    await drainScheduled(w.t);
    expect(await w.queue()).toEqual([]);
    expect(w.asked).toContain("ws.links.expire");
    for (let slice = 0; slice < 4 && w.stats().rows > 0; slice += 1) {
      await new Promise((resolve) => setTimeout(resolve, 260));
      w.raw.moveLinks.run();
    }
    expect(w.stats()).toMatchObject({ rows: 0, leftAlone: 1 });
    w.fail();
    // Left alone for good: another move and its repair do not touch it.
    await w.move("projects/b/x.md", "projects/x.md");
    await settle(w);
    expect(w.textOf("projects/x.md")).toBe("[about](./about.md)\n");
  });

  test("a link is never pointed where its note's readers may not go", async () => {
    const w = await movedWorld({ "projects/a/x.md": "[y](./y.md)\n", "projects/a/y.md": "Y\n", "hr/about.md": "H\n" }, { access: { hr: "private" } });
    await w.move("projects/a/y.md", "hr/y.md");
    await settle(w);
    expect(w.textOf("projects/a/x.md")).toBe("[y](./y.md)\n");
  });

  // The control plane's own trash and restore, which bring a note with no setting of its own back private
  // (`lib/nodes/trashPin.ts`), and never the object's, which give it the access it had.
  describe("a note trashed and restored through the control plane", () => {
    const [X, K] = ["projects/a/x.md", "projects/a/k.md"];
    const TEXT = "[k](./k.md) and [k](projects/a/k.md)\n";
    const restored = async (access: Record<string, "team" | "private"> = {}) => {
      const w = await movedWorld({ [X]: TEXT, [K]: "K\n", "projects/b/about.md": "B\n" }, { access });
      const { workspaceId } = w;
      const k = w.idAt(K);
      const as = asUser(w.t, w.owner);
      const { to } = await as.action(api.functions.files.trashEntry, { workspaceId, path: K });
      await settle(w);
      expect(w.idAt(K)).toBeNull();
      await as.action(api.functions.files.restoreTrashEntry, { workspaceId, from: to, to: K });
      await settle(w);
      expect(w.idAt(K)).toBe(k);
      return { w, k };
    };
    const openToTeam = async (w: Awaited<ReturnType<typeof movedWorld>>) => {
      const { t, owner, workspaceId } = w;
      expect(await t.mutation(internal.functions.nodesAccess.setAccess, { workspaceId, path: K, base: "team", kind: "file", actor: { userId: owner, role: "owner" } })).toMatchObject({ ok: true });
      await w.push();
    };
    const moves = [
      { what: "the restored note", from: K, to: "projects/b/k.md", at: X },
      { what: "the note that links to it", from: X, to: "projects/b/x.md", at: "projects/b/x.md" },
    ];
    for (const { what, from, to, at } of moves) {
      test(`${what} moves: a team note's links to it, now private, keep their text`, async () => {
        const { w } = await restored();
        await w.move(from, to);
        await settle(w);
        expect(w.textOf(at)).toBe(TEXT);
      });

      test(`${what} moves after its owner opened it again: the links stay as they were (rule 8)`, async () => {
        const { w } = await restored();
        await openToTeam(w);
        await w.move(from, to);
        await settle(w);
        expect(w.textOf(at)).toBe(TEXT);
      });

      test(`${what} moves in a private folder: the links follow`, async () => {
        const { w, k } = await restored({ projects: "private" });
        await w.move(from, to);
        await settle(w);
        expect(w.opens(at)).toEqual([k, k]);
      });
    }
  });

  test("a sealed linking note does not follow a pinned target that was private when it was restored or moved", async () => {
    const [X, K] = ["projects/a/x.md", "projects/a/k.md"];
    const TEXT = "[k](./k.md)\n";
    const w = await movedWorld({ [X]: TEXT, [K]: "K\n", "projects/a/z.md": "Z\n", "projects/b/about.md": "B\n" });
    const { workspaceId } = w;
    const k = w.idAt(K);
    const as = asUser(w.t, w.owner);
    const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
    const saveRaw = (path: string, text: string) => {
      const row = w.raw.rows.byPath(path);
      const key = row.storageKey ?? `notes/${row.noteId}.md`;
      return w.raw.objects.put(key, text);
    };
    const pinOf = (path: string): string | null => {
      const row = w.raw.rows.byPath(path);
      const held = w.raw.sql.exec("SELECT pin FROM ws_link_state WHERE key = ? AND pin IS NOT NULL", row.storageKey ?? `notes/${row.noteId}.md`).toArray()[0] as { pin?: string } | undefined;
      return held?.pin ?? null;
    };
    // K trashed through the control plane, and a repair of another move pins X's link to K in the trash.
    const { to } = await as.action(api.functions.files.trashEntry, { workspaceId, path: K });
    await w.push();
    await w.move("projects/a/z.md", "projects/a/z2.md");
    await settle(w);
    expect(pinOf(X)).not.toBeNull();
    await saveRaw(X, sealed);
    // K returns private and moves while X is sealed; its owner opens it to the team before any repair judges the move.
    await as.action(api.functions.files.restoreTrashEntry, { workspaceId, from: to, to: K });
    await settle(w);
    await w.move(K, "projects/b/k.md");
    expect(await w.t.mutation(internal.functions.nodesAccess.setAccess, { workspaceId, path: "projects/b/k.md", base: "team", kind: "file", actor: { userId: w.owner, role: "owner" } })).toMatchObject({ ok: true });
    await w.push();
    await settle(w);
    expect(w.marks(X)).toEqual(["./k.md"]);
    // Decrypted afterwards and moved again: the link stays as it was.
    await saveRaw(X, TEXT);
    await w.move("projects/b/k.md", "projects/d/k.md");
    await settle(w);
    expect(w.textOf(X)).toBe(TEXT);
    expect(w.opens(X)[0]).not.toBe(k);
  });

  test("a gateway that does not know the call yet is repaired as it was before the log", async () => {
    const w = await movedWorld({ "projects/x.md": "[y](/projects/a/y.md)\n", "projects/a/y.md": "Y\n", "projects/b/about.md": "B\n" }, { flag: "off" });
    const y = w.idAt("projects/a/y.md");
    w.answer("ws.links.waiting", () => Response.json({ error: "unknown_op" }, { status: 400 }));
    await w.move("projects/a/y.md", "projects/b/y.md");
    await settle(w);
    expect(w.opens("projects/x.md")).toEqual([y]);
  });

  test("a call refused for any other reason is tried again, and never read as no log", async () => {
    const w = await movedWorld({ "projects/x.md": "[y](/projects/a/y.md)\n", "projects/a/y.md": "Y\n", "projects/b/about.md": "B\n" });
    w.answer("ws.links.waiting", () => Response.json({ error: "refused" }, { status: 400 }));
    await w.move("projects/a/y.md", "projects/b/y.md");
    await w.repair();
    expect(w.textOf("projects/x.md")).toBe("[y](/projects/a/y.md)\n");
    expect(await w.queue()).toHaveLength(1);
  });

  test("a move from before the log, still queued when it starts, is followed by its names", async () => {
    const w = await movedWorld({ "projects/x.md": "[y](/projects/a/y.md) [[projects/a/y]]\n", "projects/a/y.md": "[z](./z.md)\n", "projects/a/z.md": "Z\n", "projects/b/about.md": "B\n" }, { flag: "off" });
    const y = w.idAt("projects/a/y.md");
    await w.move("projects/a/y.md", "projects/b/y.md");
    w.restart("on");
    await settle(w);
    expect(w.opens("projects/x.md")).toEqual([y, y]);
    // The moved note's own link was written in a folder nothing says: it keeps its text.
    expect(w.textOf("projects/b/y.md")).toBe("[z](./z.md)\n");
  });

  test("two moves queued before the log starts: an emptied log between them still follows links to the second", async () => {
    const w = await movedWorld({ "projects/x.md": "[y](/projects/a/y.md) [[projects/a/y]]\n", "projects/a/y.md": "Y\n", "projects/a/w.md": "W\n", "projects/a/z.md": "Z\n", "projects/b/about.md": "B\n", "projects/c/about.md": "C\n" }, { flag: "off" });
    const y = w.idAt("projects/a/y.md");
    await w.move("projects/a/w.md", "projects/c/w.md");
    await w.move("projects/a/y.md", "projects/b/y.md");
    w.restart("on");
    // A logged move lands before either queued entry is repaired; repairing the first empties the log.
    await w.move("projects/a/z.md", "projects/c/z.md");
    await settle(w);
    expect(w.opens("projects/x.md")).toEqual([y, y]);
  });

  for (const ahead of [1_000, 3_600_000]) {
    test(`two moves queued before the log starts: a control-plane clock ${ahead} ms ahead of the log's start still follows the second`, async () => {
      const w = await movedWorld({ "projects/x.md": "[y](/projects/a/y.md) [[projects/a/y]]\n", "projects/a/y.md": "Y\n", "projects/a/w.md": "W\n", "projects/a/z.md": "Z\n", "projects/b/about.md": "B\n", "projects/c/about.md": "C\n" }, { flag: "off" });
      const y = w.idAt("projects/a/y.md");
      await w.move("projects/a/w.md", "projects/c/w.md");
      await w.move("projects/a/y.md", "projects/b/y.md");
      const queued = (await w.queue()).find((entry) => entry.pairs.some((pair) => pair.from === "projects/a/y.md"));
      expect(queued).toBeDefined();
      w.restart("on");
      // The control plane's clock is ahead of the object's: the queued move reads as after the log began by raw times.
      w.raw.sql.exec("UPDATE ws_move_state SET value = ? WHERE name = 'startedAt'", queued!.createdAt - ahead);
      // A logged move lands before either queued entry is repaired; repairing the first empties the log.
      await w.move("projects/a/z.md", "projects/c/z.md");
      await settle(w);
      expect(w.opens("projects/x.md")).toEqual([y, y]);
    });
  }

  test("a move queued after the log started that the log then emptied is not taken as pre-log, even when the times read it as before the start", async () => {
    const w = await movedWorld({ "projects/x.md": "[y](/projects/a/y.md)\n", "projects/a/y.md": "Y\n", "projects/b/about.md": "B\n", "projects/c/about.md": "C\n" });
    await w.move("projects/a/y.md", "projects/b/y.md");
    const queued = (await w.queue()).find((entry) => entry.pairs.some((pair) => pair.from === "projects/a/y.md"));
    expect(queued).toBeDefined();
    // The log is emptied before the queued entry is repaired, and its clock reads the move as before the log's start.
    emptyLog(w, queued!.createdAt + 1_000);
    await settle(w);
    // A logged move whose row was emptied is not followed by path links: the old path stays as written.
    expect(w.textOf("projects/x.md")).toContain("[y](/projects/a/y.md)");
    expect(w.opens("projects/x.md")[0]).toBeNull();
  });

  test("a move queued before the log starts, with no start time stored, still follows by its names", async () => {
    const w = await movedWorld({ "projects/x.md": "[y](/projects/a/y.md) [[projects/a/y]]\n", "projects/a/y.md": "Y\n", "projects/b/about.md": "B\n" }, { flag: "off" });
    const y = w.idAt("projects/a/y.md");
    await w.move("projects/a/y.md", "projects/b/y.md");
    w.restart("on");
    // An object whose log state has no startedAt reads 0, which is not a time.
    w.raw.sql.exec("DELETE FROM ws_move_state WHERE name = 'startedAt'");
    await settle(w);
    expect(w.opens("projects/x.md")).toEqual([y, y]);
  });

  test("a lost row to another place in emptied history does not make a queued move look logged: the pre-log link is still followed", async () => {
    const w = await movedWorld({ "projects/x.md": "[y](/projects/a/y.md) [[projects/a/y]]\n", "projects/a/y.md": "Y\n", "projects/b/about.md": "B\n", "projects/c/about.md": "C\n" }, { flag: "off" });
    const y = w.idAt("projects/a/y.md");
    await w.move("projects/a/y.md", "projects/b/y.md");
    w.restart("on");
    // The log has emptied a lost row from the old name to another place: it is history, not this move.
    w.raw.sql.exec("INSERT INTO ws_move_old (seq, src, dst, lost, at) VALUES (1, 'projects/a/y.md', 'projects/a/z.md', 1, ?)", Date.now());
    w.raw.sql.exec("INSERT INTO ws_move_state (name, value) VALUES ('base', 1) ON CONFLICT(name) DO UPDATE SET value = 1");
    w.raw.sql.exec("INSERT INTO ws_move_state (name, value) VALUES ('seq', 1) ON CONFLICT(name) DO UPDATE SET value = 1");
    w.raw.sql.exec("INSERT INTO ws_move_state (name, value) VALUES ('settled', 1) ON CONFLICT(name) DO UPDATE SET value = 1");
    await settle(w);
    expect(w.opens("projects/x.md")).toEqual([y, y]);
  });

  test("with no history of emptied rows, an unmatched move falls back to the queue time and start", async () => {
    const w = await movedWorld({ "projects/x.md": "[y](/projects/a/y.md)\n", "projects/a/y.md": "Y\n", "projects/b/about.md": "B\n", "projects/c/about.md": "C\n" });
    const y = w.idAt("projects/a/y.md");
    await w.move("projects/a/y.md", "projects/b/y.md");
    const queued = (await w.queue()).find((entry) => entry.pairs.some((pair) => pair.from === "projects/a/y.md"));
    expect(queued).toBeDefined();
    // An object whose log started before this change has no emptied history: the row is gone and history is unknown.
    emptyLog(w, queued!.createdAt + 1_000);
    w.raw.sql.exec("DELETE FROM ws_move_old");
    w.raw.sql.exec("INSERT INTO ws_move_state (name, value) VALUES ('history', 0) ON CONFLICT(name) DO UPDATE SET value = 0");
    await settle(w);
    // The queue time reads before the start, the old fallback says pre-log, and the old path is empty.
    expect(w.opens("projects/x.md")).toEqual([y]);
  });

  test("a move the log held and emptied, with no start time stored, is not pre-log: the path link stays as written", async () => {
    const w = await movedWorld({ "projects/x.md": "[y](/projects/a/y.md) [[y]]\n", "projects/a/y.md": "Y\n", "projects/b/about.md": "B\n" });
    await w.move("projects/a/y.md", "projects/b/y.md");
    emptyLog(w);
    // The log has started and emptied (base > 0) and its startedAt is missing: no start time to compare, but the
    // emptied row still says the log held this move.
    w.raw.sql.exec("DELETE FROM ws_move_state WHERE name = 'startedAt'");
    await settle(w);
    expect(w.textOf("projects/x.md")).toContain("[y](/projects/a/y.md)");
    expect(w.opens("projects/x.md")[0]).toBeNull();
  });

  test("but not where another note has taken the old name since", async () => {
    const w = await movedWorld({ "projects/x.md": "X\n", "projects/a/y.md": "Y\n", "projects/n.md": "N\n", "projects/b/about.md": "B\n" }, { flag: "off" });
    const n = w.idAt("projects/n.md");
    await w.move("projects/a/y.md", "projects/b/y.md");
    await w.move("projects/n.md", "projects/a/y.md");
    w.restart("on");
    await w.save("projects/x.md", "[n](/projects/a/y.md)\n");
    await settle(w);
    expect(w.opens("projects/x.md")).toEqual([n]);
  });

  test("with the switch off the object says so, and the queue works as it did", async () => {
    const w = await movedWorld({ "projects/a/x.md": "[y](./y.md) [[projects/a/y]]\n", "projects/a/y.md": "Y\n", "projects/b/about.md": "B\n" }, { flag: "off" });
    const y = w.idAt("projects/a/y.md");
    await w.move("projects/a/y.md", "projects/b/y.md");
    await settle(w);
    expect(w.opens("projects/a/x.md")).toEqual([y, y]);
  });
});

describe("bare names and area lines, beside the log", () => {
  test("foo.md become foo/about.md is followed by its name, as a path", async () => {
    const w = await movedWorld({ "projects/x.md": "[[foo]]\n", "projects/foo.md": "F\n", "projects/about.md": "P\n", "projects/foo/z.md": "Z\n" });
    const foo = w.idAt("projects/foo.md");
    await w.move("projects/foo.md", "projects/foo/about.md");
    await settle(w);
    expect(w.opens("projects/x.md")).toEqual([foo]);
  });

  test("a name whose note has moved on since is written where the note is, and never where it was", async () => {
    const w = await movedWorld({ "projects/x.md": "[[foo]]\n", "projects/foo.md": "F\n", "projects/about.md": "P\n", "projects/foo/z.md": "Z\n", "projects/b/z.md": "Z\n", "projects/new.md": "N\n" });
    const foo = w.idAt("projects/foo.md");
    let once = false;
    w.onCall(async (op) => {
      if (op !== "ws.links.waiting" || once) return;
      once = true;
      // Its place taken by another note, before this repair has read anything.
      await w.move("projects/foo/about.md", "projects/b/about.md");
      await w.move("projects/new.md", "projects/foo/about.md");
    });
    await w.move("projects/foo.md", "projects/foo/about.md");
    await settle(w);
    expect(once).toBe(true);
    for (const opened of w.opens("projects/x.md")) expect([foo, null]).toContain(opened);
  });

  test("a name's note moving during the save is caught, and followed", async () => {
    const w = await movedWorld({ "projects/x.md": "[[foo]]\n", "projects/foo.md": "F\n", "projects/about.md": "P\n", "projects/foo/z.md": "Z\n", "projects/b/z.md": "Z\n" });
    const foo = w.idAt("projects/foo.md");
    let once = false;
    w.onCall(async (op) => {
      if (op !== "ws.links.save" || once) return;
      once = true;
      await w.move("projects/foo/about.md", "projects/b/about.md");
    });
    await w.move("projects/foo.md", "projects/foo/about.md");
    await settle(w);
    expect(once).toBe(true);
    expect(w.opens("projects/x.md")).toEqual([foo]);
  });

  test("the owner's pins and recents follow a note and a folder", async () => {
    const w = await movedWorld({ "projects/a/plan.md": "P\n", "projects/b/note.md": "N\n", "areas/z.md": "Z\n" });
    await w.t.run(async (ctx) => {
      const place = { userId: w.owner, workspaceId: w.workspaceId };
      await ctx.db.insert("placePins", { ...place, kind: "note", path: "projects/a/plan.md", order: 1, pinnedAt: 1 } as never);
      await ctx.db.insert("placeRecents", { ...place, path: "projects/b/note.md", at: 1 } as never);
    });
    await w.move("projects/a/plan.md", "areas/plan.md");
    await w.move("projects/b", "areas/b");
    await settle(w);
    const paths = await w.t.run(async (ctx) => [...(await ctx.db.query("placePins").collect()), ...(await ctx.db.query("placeRecents").collect())].map((place) => place.path));
    expect(paths).toEqual(["areas/plan.md", "areas/b/note.md"]);
  });

  test("a folder's own name is no note's: a bare link to a note called the same stays", async () => {
    const w = await movedWorld({ "projects/ops/x.md": "X\n", "areas/ops.md": "Ops\n", "areas/z.md": "[[ops]]\n" });
    await w.move("projects/ops", "projects/running");
    await settle(w);
    expect(w.textOf("areas/z.md")).toBe("[[ops]]\n");
  });

  test("a real unique-name rename is not rewritten for a target that moved while private and opened before the repair", async () => {
    const w = await movedWorld(
      { "projects/x.md": "[[foo]]\nkeep\n", "projects/foo.md": "F\n", "projects/about.md": "P\n", "secret/keep.md": "S\n" },
      { access: { secret: "private" } },
    );
    await w.move("projects/foo.md", "secret/bar.md");
    // Its owner opens the folder to the team after the move and before the queued repair runs.
    await setFolder(w.t, w.workspaceId, w.owner, "secret", "team");
    await w.push();
    await settle(w);
    expect(w.textOf("projects/x.md")).toBe("[[foo]]\nkeep\n");
  });

  test("a project's area line follows its area's folder", async () => {
    const w = await movedWorld({ "projects/p/about.md": "---\narea: areas/ops\n---\n\n# P\n", "areas/ops/about.md": "# Ops\n", "areas/z.md": "Z\n" }, { access: { areas: "team" } });
    await w.move("areas/ops", "areas/running");
    await settle(w);
    expect(w.textOf("projects/p/about.md")).toContain("area: areas/running\n");
  });
});
