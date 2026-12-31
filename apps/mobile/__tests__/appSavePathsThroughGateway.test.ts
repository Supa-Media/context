import { describe, expect, test } from "@jest/globals";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { gatewayFirstWriter } from "../features/console/files/useWriteNote";
import { writeNoteWith } from "../features/meetings/noteCalls";

/**
 * The app's remaining whole-note saves (notes off Convex, part (c), approved by the owner on 2026-11-29) take
 * `useWriteNote`: through the gateway into the workspace object (`files.app-saves-in-objects` launched to everyone on
 * 2026-12-07), and the control plane's `files.writeNote` only when the gateway answers 409 `not_object` (an envelope
 * or a locked note, a form, a Tex note) or the save is a kind the gateway does not take. The admin AI notes, a locked
 * note's envelope and a meeting's note are the three moved here. Removing a lock stays on
 * `files.removeNoteEncryption`: the gateway has no door for it.
 *
 * Sabotage, confirmed (applied, run, named case failing, reverted):
 *  1. `useMeetings.ts` back on `writeNoteThrough(convex)` fails "every moved save path takes useWriteNote".
 *  2. `writeNoteWith` ignoring its `write` fails "a meeting's note goes through the gateway".
 */

const WRITTEN = { kind: "written", path: "meetings/standup.md", etag: "c2.doc.rev2", bytes: 9, conflictCheck: "conditional", forms: { created: [], occupied: [] } };

function writer(options: { slug?: string | null; answers: { status: number; body: unknown }[] }) {
  const convex: unknown[] = [];
  const sent: string[] = [];
  const write = gatewayFirstWriter({
    action: (async (args: unknown) => {
      convex.push(args);
      return { ...WRITTEN, etag: "from-convex" };
    }) as never,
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
  return { write, convex, sent };
}

describe("a meeting's note saves as the editor's do", () => {
  const meeting = { workspaceId: "ws1", path: "meetings/standup.md", text: "# Standup\n" };

  test("a meeting's note goes through the gateway", async () => {
    const { write, convex, sent } = writer({ answers: [{ status: 200, body: WRITTEN }] });
    const result = await writeNoteWith(write as never)(meeting as never);
    expect(result.path).toBe(WRITTEN.path);
    expect([convex.length, sent]).toEqual([0, ["https://gateway.test/@alice/files/write"]]);
  });

  test("with no slug for its workspace it is the control plane's files.writeNote, and the gateway is never asked", async () => {
    const { write, convex, sent } = writer({ slug: null, answers: [{ status: 200, body: WRITTEN }] });
    await writeNoteWith(write as never)({ ...meeting, expectedEtag: "c2.doc.rev1" } as never);
    expect(sent).toEqual([]);
    expect(convex).toEqual([{ ...meeting, expectedEtag: "c2.doc.rev1" }]);
  });

  test("a kind the gateway hands back (a locked note's envelope) lands through the control plane", async () => {
    const { write, convex, sent } = writer({ answers: [{ status: 409, body: { error: "not_object" } }] });
    const envelope = { workspaceId: "ws1", path: "areas/locked.md", text: "<!-- context:encrypted v1 -->\n..." };
    expect((await write(envelope as never)).etag).toBe("from-convex");
    expect([sent.length, convex]).toEqual([1, [envelope]]);
  });
});

describe("every moved save path takes useWriteNote", () => {
  const source = (file: string) => readFileSync(join(__dirname, "..", file), "utf8");
  const moved = ["features/admin/useAiNote.ts", "features/console/encryption/useNoteEncryption.ts", "features/meetings/useMeetings.ts"];

  test.each(moved)("%s saves through useWriteNote, never files.writeNote directly", (file) => {
    const code = source(file);
    expect(code).toMatch(/=\s*useWriteNote\(\)/);
    expect(code).not.toMatch(/useAction\(api\.functions\.files\.writeNote\)/);
    expect(code).not.toMatch(/writeNoteThrough\(/);
  });

  test("removing a lock is still the control plane's own door", () => {
    expect(source("features/console/encryption/useNoteEncryption.ts")).toMatch(/useAction\(api\.functions\.files\.removeNoteEncryption\)/);
  });

  test("a save's slug is resolved for its own workspace, not from a possibly truncated workspace list", () => {
    const code = source("features/console/files/useWriteNote.ts");
    expect(code).toMatch(/api\.functions\.workspaces\.listMyWorkspaces[\s\S]*workspaceId/);
    expect(code).not.toMatch(/api\.functions\.workspaces\.getWorkspace/);
  });

  test("outside useWriteNote, only the meetings' Convex-client writer and the outbox's type name files.writeNote", () => {
    const allowed = ["features/console/files/useWriteNote.ts", "features/meetings/noteCalls.ts", "features/console/liveConsole/useOfflineUpkeep.ts"];
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(join(__dirname, "..", dir))) {
        const rel = `${dir}/${name}`;
        if (statSync(join(__dirname, "..", rel)).isDirectory()) walk(rel);
        else if (/\.tsx?$/.test(name) && /api\.functions\.files\.writeNote\b/.test(source(rel))) found.push(rel);
      }
    };
    walk("features");
    expect(found.filter((file) => !allowed.includes(file))).toEqual([]);
  });
});
