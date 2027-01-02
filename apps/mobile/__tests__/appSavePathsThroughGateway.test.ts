import { describe, expect, test } from "@jest/globals";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { gatewayWriter } from "../features/console/files/useWriteNote";
import { writeNoteWith } from "../features/meetings/noteCalls";
import { appScreensHere } from "./appScreens";

/**
 * The app's other whole-note saves take `useWriteNote`, the one door a save has (SUPA-93): the admin AI notes, a locked
 * note's envelope and taking its lock off, and a meeting's note.
 *
 * Sabotage, confirmed (applied, run, named case failing, reverted):
 *  1. `writeNoteWith` ignoring its `write` fails "a meeting's note goes through the gateway".
 *  2. Any app file calling `api.functions.files.writeNote` fails "nothing in the app asks the control plane to save".
 */

const WRITTEN = { kind: "written", path: "meetings/standup.md", etag: "c2.doc.rev2", bytes: 9, conflictCheck: "conditional", forms: { created: [], occupied: [] } };

function writer(options: { slug?: string | null; answers: { status: number; body: unknown }[] }) {
  const sent: string[] = [];
  const write = gatewayWriter({
    route: async () => ({ slug: options.slug === undefined ? "alice" : options.slug }),
    token: async () => "grant",
    endpoint: "https://gateway.test/mcp",
    fetchImpl: (async (url: string) => {
      sent.push(url);
      const next = options.answers.shift();
      if (next === undefined) throw new TypeError("offline");
      return { status: next.status, json: async () => next.body } as Response;
    }) as unknown as typeof fetch,
  });
  return { write, sent };
}

describe("a meeting's note saves as the editor's do", () => {
  const meeting = { workspaceId: "ws1", path: "meetings/standup.md", text: "# Standup\n" };

  test("a meeting's note goes through the gateway", async () => {
    const { write, sent } = writer({ answers: [{ status: 200, body: WRITTEN }] });
    const result = await writeNoteWith(write as never)(meeting as never);
    expect(result.path).toBe(WRITTEN.path);
    expect(sent).toEqual(["https://gateway.test/@alice/files/write"]);
  });
});

describe("every moved save path takes useWriteNote", () => {
  const source = (file: string) => readFileSync(join(__dirname, "..", file), "utf8");
  const moved = ["features/admin/useAiNote.ts", "features/console/encryption/useNoteEncryption.ts", "features/meetings/useMeetings.ts"];

  test.each(moved)("%s saves through useWriteNote", (file) => {
    expect(source(file)).toMatch(/=\s*useWriteNote\(\)/);
  });

  test("a save's slug is resolved for its own workspace, not from a possibly truncated workspace list", () => {
    const code = source("features/console/files/useWriteNote.ts");
    expect(code).toMatch(/api\.functions\.workspaces\.listMyWorkspaces[\s\S]*workspaceId/);
    expect(code).not.toMatch(/api\.functions\.workspaces\.getWorkspace/);
  });

  test("nothing in the app asks the control plane to save", () => {
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(join(__dirname, "..", dir))) {
        const rel = `${dir}/${name}`;
        if (statSync(join(__dirname, "..", rel)).isDirectory()) walk(rel);
        else if (/\.tsx?$/.test(name) && /functions\.files\.(writeNote|removeNoteEncryption)\b/.test(source(rel))) found.push(rel);
      }
    };
    for (const dir of ["app", "features", ...appScreensHere]) walk(dir);
    expect(found).toEqual([]);
  });
});
