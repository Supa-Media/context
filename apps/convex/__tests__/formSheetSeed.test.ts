import { describe, expect, test } from "vitest";
import type { FileStore } from "../functions/lib/fileOps";
import { seedResponsesFile } from "../functions/lib/formSheetSeed";

/** A store that cannot create absent-only: the answers sheet must be refused, never written unconditionally (SUPA-484). */
function storeWithoutCreate(): FileStore & { puts: unknown[] } {
  const puts: unknown[] = [];
  return {
    puts,
    capabilities: { conditionalWrite: true, conditionalCreate: false, conditionalDelete: false },
    async get() {
      return null;
    },
    async put(...args: unknown[]) {
      puts.push(args);
      throw new Error("a create without conditionalCreate must not call put");
    },
    async list() {
      return { objects: [], truncated: false };
    },
    async delete() {},
  } as unknown as FileStore & { puts: unknown[] };
}

describe("seedResponsesFile refuses a create when storage cannot create absent-only (SUPA-484)", () => {
  test("an answers sheet is reported uncreatable and nothing is written", async () => {
    const store = storeWithoutCreate();
    const result = await seedResponsesFile(store, "forms/serve/serve.csv", {
      id: "serve",
      responses: "forms/serve/serve.csv",
      fields: [{ name: "name", type: "line", max: 120, required: true }],
      layout: "table",
      submit: "member",
    } as Parameters<typeof seedResponsesFile>[2]);
    expect(result).toBe("uncreatable");
    expect(store.puts).toEqual([]);
  });
});
