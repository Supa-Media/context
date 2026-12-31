import { expect, test } from "vitest";
import { moveRows } from "../rowEdits.helpers";
import { clearanceOf } from "../../functions/lib/clearance";
import { type FileStore, readFile, writeFile } from "../../functions/lib/fileOps";
import { NOW, bucket, capture } from "./fixtures.helpers";
import { keyedBucket, keyAt, textAt } from "./keyedFixture.fileops1.helpers";

test("a cell save through the fallback keeps a newer status and reports conflict", async () => {
  const store = bucket({ conditional: true });
  const path = "1-projects/context-lc.md";
  const clearance = clearanceOf("private");
  const text = (status: string) => `---\nstatus: ${status}\n---\n# Plan`;
  Object.assign(store, { oneWrite: () => store, noteIdAt: async () => "row-a" });
  store.seed(path, text("planned"));
  const first = await readFile(store, { path, clearance });
  const options = { path, clearance, expectedEtag: first.etag, now: NOW };
  expect(first.noteId).toBe("row-a");
  const cell = { ...options, onlyCurrent: true, expectedNoteId: first.noteId };
  const other = await capture(() => writeFile(store, { ...cell, expectedNoteId: "row-b", text: text("active") }));
  expect(other.code).toBe("CONFLICT");
  const declined = await capture(() => writeFile(store, { ...cell, text: text("active") }));
  expect(declined.code).toBe("CONFLICT");
  expect((await readFile(store, { path, clearance })).text).toBe(text("planned"));
  await writeFile(store, { ...options, text: text("cancelled") });
  const error = await capture(() => writeFile(store, { ...cell, text: text("active") }));
  expect(error.code).toBe("CONFLICT");
  expect((await readFile(store, { path, clearance })).text).toBe(text("cancelled"));
});

test("a cell save needs conditional writes, while a whole-note edit can still use read-compare", async () => {
  const store = bucket({ ignoreIfMatch: true });
  const path = "1-projects/context-lc.md";
  const clearance = clearanceOf("private");
  const before = await readFile(store, { path, clearance });
  const edit = { path, clearance, expectedEtag: before.etag, text: "# Next\n", now: NOW };
  const failure = await capture(() => writeFile(store, { ...edit, onlyCurrent: true }));
  expect(failure.code).toBe("STORAGE_UNSAFE");
  expect((await readFile(store, { path, clearance })).etag).toBe(before.etag);
  expect((await writeFile(store, edit)).conflictCheck).toBe("read-compare");
});

test("the fallback cannot edit a moved row after resolving its ID", async () => {
  const path = "1-projects/old.md";
  const to = "1-projects/renamed.md";
  const template = "---\nstatus: planned\n---\n# Task";
  const fixture = await keyedBucket({ [path]: template });
  const key = await keyAt(fixture, path);
  const clearance = clearanceOf("private");
  const { noteId, etag } = await readFile(fixture.store, { path, clearance });
  const get = fixture.raw.get;
  let moved = false;
  fixture.raw.get = async (...args) => {
    if (!moved && args[0] === key) {
      moved = true;
      await moveRows(fixture.t, fixture.workspaceId, path, to);
      await fixture.store.put(path, template);
    }
    return get(...args);
  };
  const edit = { path, clearance, now: NOW, text: template.replace("planned", "done"), onlyCurrent: true, expectedNoteId: noteId, expectedEtag: etag };
  const failure = await capture(() => writeFile(fixture.store, edit));
  expect(moved).toBe(true);
  expect(failure.code).toBe("CONFLICT");
  expect(await textAt(fixture, to)).toBe(template);
  expect(await textAt(fixture, path)).toBe(template);
});

test("the console sends a form note cell to the same workspace object and never falls back after a move", async () => {
  const { consoleWorkspaceRouting } = await import("../../functions/lib/rowWatch/consoleRouting");
  const { withWorkspaceRouting } = await import("../../../mcp/src/store/workspaceRouting.js");
  const { withIdLayout } = await import("../../../mcp/src/store/idLayout.js");
  const path = "1-projects/form.md";
  const noteId = "0199a000-0000-7000-8000-000000000001";
  const key = "notes/" + noteId + ".md";
  const clearance = clearanceOf("private");
  const form = "# Form\n\n```form\nid: rsvp\nfields:\n  - name: who\n    type: text\n```\n";
  const template = "---\nstatus: planned\n---\n" + form;
  const bodies = bucket({ conditional: true });
  bodies.seed(key, template);
  const etag = (await bodies.get(key))!.etag;
  const ctx = { runQuery: async () => ({ home: "object", backfilledAt: NOW }), runMutation: async () => {} };
  const calls: unknown[] = [];
  let moved = false;
  const routing = await consoleWorkspaceRouting(ctx as never, "ws1" as never, {
    cell: true,
    env: { STORAGE_MOVER_ORIGIN: "https://gateway.example.invalid", GATEWAY_SECRET: "test-secret" },
    fetchImpl: (async (_url: string, init: RequestInit) => {
      const { op } = JSON.parse(decodeURIComponent(new Headers(init.headers).get("x-tex-call")!));
      const fields = JSON.parse(new TextDecoder().decode(init.body as ArrayBuffer));
      calls.push({ op, ...fields });
      if (moved) return Response.json({ served: false, reason: "row_moved" });
      bodies.seed(key, fields.text);
      return Response.json({ served: true, result: { text: fields.text, etag: "v2" } });
    }) as typeof fetch,
  });
  const client = routing.options.workspaceStore!("ws1")!;
  const routed = withWorkspaceRouting(bucket({ conditional: true }), {
    workspaceId: "ws1", client: { ...client, bodies }, known: { home: "object", backfilledAt: NOW },
  });
  const store = withIdLayout(routed, {
    lookup: async () => ({ keyed: true, notes: { [path]: { state: "keyed", noteId, key, etag } } }),
    wrote: async () => {}, adopt: async () => ({ adopted: false }), removed: async () => {},
  }) as FileStore;
  const edit = { path, clearance, now: NOW, text: template.replace("planned", "done"), onlyCurrent: true, expectedNoteId: noteId, expectedEtag: etag };
  const changed = await capture(() => writeFile(store, { ...edit, text: edit.text.replace("status:", "pos: pos-2\nstatus:") }));
  expect(changed.code).toBe("CONFLICT");
  expect(calls).toHaveLength(0);
  expect((await writeFile(store, edit)).etag).toBe("v2");
  expect(calls).toEqual([expect.objectContaining({ op: "ws.collab.replace", path, noteId, key, expectedEtag: etag, text: edit.text })]);
  moved = true;
  const refused = await capture(() => writeFile(store, { ...edit, expectedEtag: "v2", text: template }));
  expect(refused.code).toBe("CONFLICT");
  expect(calls).toHaveLength(2);
  await expect((await bodies.get(key))!.text()).resolves.toBe(edit.text);
});

test("the object's seat refusal on a selected card save is SEAT_READ_ONLY with its sentence, never STORAGE_FAILED", async () => {
  const store = bucket({ conditional: true });
  const path = "areas/people/ada.md";
  const card = '---\nkind: person\nholder: "@ada"\ndelegate: Rex\n---\n# Ada\n';
  const moved = card.replace("delegate: Rex", "delegate: Quill");
  const clearance = clearanceOf("private");
  store.seed(path, card);
  const first = await readFile(store, { path, clearance });
  const message = "refused: delegate on areas/people/ada.md says who @ada's executive assistant and missed-asks bot are, and only @ada may change it. Leave that line as it is, then try again. Nothing was written.";
  Object.assign(store, {
    oneWrite: () => store,
    noteIdAt: async () => "row-a",
    replaceInObject: async () => ({ served: true, error: { code: "SEAT_READ_ONLY", message } }),
  });
  const error = await capture(() =>
    writeFile(store, { path, clearance, now: NOW, text: moved, onlyCurrent: true, expectedNoteId: "row-a", expectedEtag: first.etag, actorName: "@ada" }),
  );
  expect(error.code).toBe("SEAT_READ_ONLY");
  expect(error.message).toBe(message);
  expect((await readFile(store, { path, clearance })).text).toBe(card);
});
