/**
 * Two form submissions racing on a responses note that has a started
 * collaboration document.
 *
 * `runFormAction` reads the response file, renders its row, and writes through
 * `writeResponsesFile`. When the note already has a collaboration document the
 * write goes through `replaceText`, whose base must be the version the rendered
 * text was built from. Passing the revision a fresh read returned makes the
 * engine rebase the rendered text over that revision, dropping a row another
 * submission committed in between while still answering success. The loser has
 * to be refused and retried so both rows survive.
 */

import { describe, expect, test } from "vitest";
import { readDocument } from "@context/collaboration";
import { clearanceOf } from "../functions/lib/clearance";
import { runFormAction } from "../functions/lib/formOps";
import type { FileStore } from "../functions/lib/fileOps";
import { PRIVACY_KEY } from "../functions/lib/privacy";
import {
  emptyResponsesFile,
  parseFormBlocks,
  parseResponsesFile,
} from "../../mcp/src/forms.js";
import { memoryStore, type MemoryStore } from "./storeStub.helpers";
import { renderPrivacyManifest } from "./seededRules.helpers";

const RACE_FORM = [
  "```form",
  "id: bugs",
  "responses: responses.md",
  "layout: table",
  "submit: member",
  "votes: named",
  "fields:",
  "  - { name: summary, type: line, max: 120, required: true }",
  "```",
].join("\n");

describe("two submissions racing on a responses note with a collaboration document", () => {
  test("the submission that read first is retried, and neither row is lost", async () => {
    const store = memoryStore({ conditional: true }) as MemoryStore & FileStore;
    store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
    store.seed("form.md", RACE_FORM);
    const config = (parseFormBlocks(RACE_FORM) as Array<{ config?: unknown }>)[0].config;
    store.seed("responses.md", emptyResponsesFile(config) as string);
    // A document that has already been opened in the editor: the response file
    // is written through the collaboration engine from here on.
    await readDocument(store, "responses.md");

    /*
      The store is the competing submission. The first collaboration read made
      after `runFormAction` read the response file lets another person's whole
      submission commit, then answers with the new state. Without the fix the
      engine swaps the document for our rendered text and their row disappears.
    */
    const realGet = store.get.bind(store);
    let injecting = false;
    let injected = false;
    store.get = async (key: string) => {
      if (!injected && !injecting && key.startsWith(".context/collaboration/")) {
        injected = true;
        injecting = true;
        try {
          await runFormAction(store, {
            clearance: clearanceOf("private"),
            path: "form.md",
            formId: "bugs",
            actor: { name: "@someone-else", role: "member" },
            action: { kind: "submit", values: [{ field: "summary", value: "Theirs" }] },
          });
        } finally {
          injecting = false;
        }
      }
      return realGet(key);
    };

    const result = await runFormAction(store, {
      clearance: clearanceOf("private"),
      path: "form.md",
      formId: "bugs",
      actor: { name: "@alan", role: "member" },
      action: { kind: "submit", values: [{ field: "summary", value: "Mine" }] },
    });

    expect(injected).toBe(true);
    const parsed = parseResponsesFile(store.snapshot()["responses.md"], config) as {
      responses?: Array<{ id: string; by: string; values: Record<string, string> }>;
      error?: string;
    };
    expect(parsed.error).toBeUndefined();
    expect(parsed.responses?.map((row) => row.values.summary)).toEqual(["Theirs", "Mine"]);
    expect(parsed.responses?.map((row) => row.by)).toEqual(["@someone-else", "@alan"]);
    expect(parsed.responses?.some((row) => row.id === result.responseId)).toBe(true);
  });
});
