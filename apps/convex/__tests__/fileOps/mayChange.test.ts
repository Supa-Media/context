/**
 * Somebody named only to view a note changes nothing in it, whatever their role (`functions/lib/fileOps/mayChange.ts`).
 * An editor's names come from the workspace's object now, so a note shared "can view" is one they see and may not save.
 *
 * Sabotage: drop `namedForChange` in `mayChange.ts` and every "view" line fails.
 */
import { expect, test } from "vitest";
import { PRE_PARSED_RULES } from "../../../mcp/src/privacy/engine.js";
import { clearanceOf } from "../../functions/lib/clearance";
import { emptyResponsesFile, parseFormBlocks } from "../../../mcp/src/forms.js";
import { runFormAction, type FormAction } from "../../functions/lib/formOps";
import { appendSheetRows } from "../../functions/lib/fileOps/sheetAppend";
import { removeNoteEncryption, writeFile } from "../../functions/lib/fileOps/writing";
import { exportContextMoveBatch } from "../../functions/lib/fileOps/contextMoveExport";
import { importVaultFiles } from "../../functions/lib/fileOps/vaultImport";
import type { FileStore } from "../../functions/lib/fileOps/store";
import { PRIVACY_KEY } from "../../functions/lib/privacy";
import { keyedBucket } from "./keyedFixture.fileops1.helpers";

const TOKEN = "@#paynote01";
const VIEW = clearanceOf("team", ["#paynote01"]);
const EDIT = clearanceOf("team", ["#paynote01", "#paynote01!edit"]);
const now = Date.UTC(2026, 11, 31);

async function world() {
  const { store } = await keyedBucket({ "hr/pay.md": "# Pay\n", "hr/pay.csv": "a\n1\n" });
  const rules = { rules: [{ prefix: "notes", vis: "team" }, { prefix: "hr", vis: TOKEN }], overrides: [] };
  const held = new Proxy(store, {
    get: (on, key) =>
      key === "get"
        ? async (path: string) => (path === PRIVACY_KEY ? { etag: "rows", text: async () => "", [PRE_PARSED_RULES]: rules } : await store.get(path))
        : Reflect.get(on, key, on),
  }) as FileStore;
  const etag = (await store.get("hr/pay.md"))!.etag;
  const text = async (path = "hr/pay.md") => await (await store.get(path))?.text();
  return { store: held, etag, text };
}
const codeOf = async (run: Promise<unknown>) => await run.then(() => "done", (error: { code?: string }) => error.code);

test("a save: refused in words to who may view, not found to who may not, taken from who may edit", async () => {
  const w = await world();
  const save = async (clearance: typeof VIEW) => await codeOf(writeFile(w.store, { path: "hr/pay.md", text: "# New\n", expectedEtag: w.etag, clearance, now }));
  expect(await save(VIEW)).toBe("VIEW_ONLY");
  expect(await save(clearanceOf("team"))).toBe("FILE_NOT_FOUND");
  expect(await w.text()).toBe("# Pay\n");
  expect(await save(EDIT)).toBe("done");
  expect(await w.text()).toBe("# New\n");
});

test("nor a new note, a sheet's row, a lock taken off, a vault's file or a note taken elsewhere", async () => {
  const w = await world();
  const made = { path: "hr/new.md", text: "# N\n", now };
  expect(await codeOf(writeFile(w.store, { ...made, clearance: VIEW }))).toBe("VIEW_ONLY");
  expect(await codeOf(removeNoteEncryption(w.store, { path: "hr/pay.md", text: "x", expectedEtag: w.etag, clearance: VIEW }))).toBe("VIEW_ONLY");
  expect(await codeOf(appendSheetRows(w.store, { path: "hr/pay.csv", rows: [{ a: "2" }], clearance: VIEW, now }))).toBe("VIEW_ONLY");
  expect(await w.text("hr/pay.csv")).toBe("a\n1\n");
  const files = [{ path: "hr/v.md", bytes: new TextEncoder().encode("# V\n"), contentType: "text/markdown" }];
  expect(await codeOf(importVaultFiles(w.store, { files, clearance: VIEW }))).toBe("VIEW_ONLY");
  expect(await w.text("hr/v.md")).toBeUndefined();
  const out = { from: "hr/pay.md", to: "pay.md", clearance: VIEW, now };
  expect(await codeOf(exportContextMoveBatch(w.store, out as never))).toBe("VIEW_ONLY");
});

test("an editor named only to view a form's answers changes nobody else's, and may still answer", async () => {
  const w = await world();
  const form = "```form\nid: bugs\nresponses: hr/answers.md\nlayout: table\nsubmit: member\nedit_own: true\nfields:\n  - { name: summary, type: line, max: 120, required: true }\n```\n";
  const { config } = (parseFormBlocks(form) as Array<{ config?: unknown }>)[0];
  await w.store.put("notes/form.md", form);
  await w.store.put("hr/answers.md", emptyResponsesFile(config) as string);
  const act = (name: string, clearance: typeof VIEW, action: FormAction) => runFormAction(w.store, { clearance, path: "notes/form.md", actor: { name, role: "editor" }, action });
  const values = (value: string) => [{ field: "summary", value }];
  const { responseId } = await act("@olu", VIEW, { kind: "submit", values: values("Hers") });
  expect(await codeOf(act("@olu", VIEW, { kind: "update", responseId, values: values("Hers again") }))).toBe("done");
  expect(await codeOf(act("@ben", VIEW, { kind: "update", responseId, values: values("His") }))).toBe("FORM_FORBIDDEN");
  expect(await codeOf(act("@ben", VIEW, { kind: "retract", responseId }))).toBe("FORM_FORBIDDEN");
  expect(await w.text("hr/answers.md")).toContain("Hers again");
  expect(await codeOf(act("@ben", EDIT, { kind: "retract", responseId }))).toBe("done");
});
